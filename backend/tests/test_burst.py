"""Layer 3: rings are found by improbability, and innocent look-alikes are not."""

from __future__ import annotations

import random
from datetime import datetime, timedelta

import pytest
from sqlalchemy import func, select

from app.detection import fusion
from app.detection.burst import burst_risk_score, find_bursts, scan_bursts
from app.detection.fusion import run_detection_cycle
from app.models import Alert, Transaction
from app.simulation.generator import generate_offline_trace, set_simulation_seed
from app.simulation.scenarios import SCENARIOS

START = datetime(2026, 8, 16, 12, 0, 0)
AS_OF = START + timedelta(minutes=60)


def background(n=1800, accounts=150, seed=7):
    """An hour of ordinary payments, one every two seconds."""
    rng = random.Random(seed)
    people = [f"p{i}" for i in range(accounts)]
    return [
        (*rng.sample(people, 2), rng.uniform(50, 5000), START + timedelta(seconds=2 * i))
        for i in range(n)
    ]


def leg(hub, people, *, incoming, at, seconds, amount=500.0):
    step = seconds / people
    return [
        (
            *((f"{hub}-{incoming}-{i}", hub) if incoming else (hub, f"{hub}-{incoming}-{i}")),
            amount,
            at + timedelta(seconds=step * i),
        )
        for i in range(people)
    ]


def scan(extra):
    return scan_bursts(sorted(background() + extra, key=lambda row: row[3]), 60)


def test_ordinary_traffic_raises_nothing():
    assert scan([]) == []


@pytest.mark.parametrize("minutes_ago", [5, 20, 55])
def test_a_ring_is_found_wherever_it_falls_in_the_hour(minutes_ago):
    """The mid-sem detector lost any burst older than its 15-minute window."""
    at = AS_OF - timedelta(minutes=minutes_ago)
    bursts = scan(
        leg("mule", 9, incoming=True, at=at, seconds=120)
        + leg("mule", 9, incoming=False, at=at + timedelta(seconds=140), seconds=60)
    )
    assert [burst["hub_account_id"] for burst in bursts] == ["mule"]
    assert len(bursts[0]["senders"]) == len(bursts[0]["receivers"]) == 9


def test_discovery_ignores_amounts():
    at = AS_OF - timedelta(minutes=10)
    ring = leg("mule", 9, incoming=True, at=at, seconds=120) + leg(
        "mule", 9, incoming=False, at=at + timedelta(seconds=140), seconds=60
    )
    tiny = scan([(a, b, 1.0, t) for a, b, _, t in ring])
    huge = scan([(a, b, 90_000.0, t) for a, b, _, t in ring])
    assert [b["expected_false_alarms"] for b in tiny] == [
        b["expected_false_alarms"] for b in huge
    ]


@pytest.mark.parametrize("incoming", [True, False])
def test_a_busy_shop_or_a_payroll_run_is_not_a_ring(incoming):
    at = AS_OF - timedelta(minutes=10)
    assert scan(leg("acct", 25, incoming=incoming, at=at, seconds=120)) == []


def test_one_account_can_run_two_rings_in_an_hour():
    extra = []
    for minutes_ago in (50, 10):
        at = AS_OF - timedelta(minutes=minutes_ago)
        extra += leg("mule", 9, incoming=True, at=at, seconds=120)
        extra += leg(
            "mule", 9, incoming=False, at=at + timedelta(seconds=140), seconds=60
        )
    assert len(scan(extra)) == 2


def test_score_rises_as_chance_becomes_less_likely():
    assert 0 < burst_risk_score(0.01) < burst_risk_score(1e-6) < 5.0


def test_empty_database(db_session):
    assert find_bursts(db_session, AS_OF) == []
    assert run_detection_cycle(db_session, AS_OF) == []


@pytest.fixture()
def ring_db(db_session):
    """An hour of traffic with no attacks, then one classic ring."""
    generate_offline_trace(
        db_session, n_steps=900, seed=3, start_time=START, include_attacks=False
    )
    instance = SCENARIOS["standard"].build(db_session, START + timedelta(minutes=27))
    db_session.commit()
    yield db_session, instance, START + timedelta(minutes=30)
    set_simulation_seed(None)


def test_cycle_files_the_whole_ring_under_one_case(ring_db):
    db, instance, as_of = ring_db
    run_detection_cycle(db, as_of)
    alerts = {a.account_id: a for a in db.scalars(select(Alert))}
    hub = instance["hubs"][0]

    assert alerts[hub].confidence == "high"
    assert alerts[hub].pattern_type == "fan_in_fan_out"
    caught = set(instance["members"]) & set(alerts)
    assert len(caught) >= 0.9 * len(instance["members"])
    case = {a for a in alerts if alerts[a].ring_id == alerts[hub].ring_id}
    assert case == caught, "every member, and nobody else, in one case"


def test_a_second_cycle_does_not_duplicate_alerts(ring_db):
    db, _, as_of = ring_db
    run_detection_cycle(db, as_of)
    before = db.scalar(select(func.count()).select_from(Alert))
    run_detection_cycle(db, as_of + timedelta(seconds=45))
    assert db.scalar(select(func.count()).select_from(Alert)) == before


def test_a_closed_case_stays_closed_until_more_money_moves(ring_db):
    db, instance, as_of = ring_db
    run_detection_cycle(db, as_of)
    hub = instance["hubs"][0]
    alert = db.scalar(select(Alert).where(Alert.account_id == hub))
    alert.status, alert.reviewed_at = "false_positive", as_of + timedelta(seconds=30)
    db.commit()

    run_detection_cycle(db, as_of + timedelta(seconds=45))
    count = select(func.count()).select_from(Alert).where(Alert.account_id == hub)
    assert db.scalar(count) == 1

    # The same account does it again.
    again = as_of + timedelta(minutes=2)
    for i, (sender, receiver) in enumerate(
        [(a, hub) for a in instance["members"][:8] if a != hub]
        + [(hub, a) for a in instance["members"][8:] if a != hub]
    ):
        db.add(
            Transaction(
                sender_id=sender, receiver_id=receiver, amount=100.0,
                timestamp=again + timedelta(seconds=i),
            )
        )
    db.commit()
    run_detection_cycle(db, again + timedelta(minutes=1))
    assert db.scalar(count) == 2


def test_turning_the_layer_off_restores_the_mid_sem_detector(ring_db, monkeypatch):
    db, _, as_of = ring_db
    monkeypatch.setattr(fusion, "ENABLE_BURST_SCAN", False)
    _, diagnostics = run_detection_cycle(db, as_of, return_diagnostics=True)
    assert "multiscale_selection" in diagnostics
    methods = {
        (a.feature_breakdown or {}).get("detection_method") for a in db.scalars(select(Alert))
    }
    assert "burst_scan" not in methods


def test_dashboard_reads_reuse_the_last_cycle(ring_db, monkeypatch):
    db, _, as_of = ring_db
    run_detection_cycle(db, as_of)

    def rerun(*_, **__):
        raise AssertionError("the detector ran again just to refresh the dashboard")

    monkeypatch.setattr(fusion, "compute_fused_scores", rerun)
    assert fusion.latest_fused_scores(db, as_of)
