"""Named situations for the Attack Lab and the end-to-end evaluation.

Half are mule rings the detector must catch. The other half are ordinary
activity shaped a lot like a ring, which it must leave alone: a detector that
flags everything catches every ring too.
"""

from __future__ import annotations

import random
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta

from sqlalchemy.orm import Session

from app.models import Transaction
from app.simulation.adversarial_attacks import (
    _instance_dict,
    generate_diluted_hub_attack,
    generate_minimal_ring_attack,
    generate_standard_attack,
)
from app.simulation.generator import (
    _clustered_timestamps,
    _create_fresh_account,
    _distribute_amounts,
    _generate_normal_amount,
    _generate_smurf_amount,
    _persist_transaction,
)


def _play(
    db: Session,
    start: datetime,
    key: str,
    legs: list[tuple[int, bool, float, float, Callable[[], float]]],
    *,
    is_fraud: bool,
) -> dict:
    """Run payment legs through one fresh account.

    Each leg is (people, incoming, starts after s, lasts s, amount).
    """
    hub = _create_fresh_account(db, start)
    members, transactions = {hub}, []
    for people, incoming, after, lasts, amount in legs:
        for at in _clustered_timestamps(people, lasts, start + timedelta(seconds=after)):
            other = _create_fresh_account(db, start)
            members.add(other)
            pair = (other, hub) if incoming else (hub, other)
            transactions.append(
                _persist_transaction(
                    db, *pair, amount(), at, is_fraud, commit=False,
                    attack_variant=key if is_fraud else None,
                )
            )
    db.flush()
    return _instance_dict(
        variant=key, instance_id=f"{key}:{hub}", hubs=[hub], members=members,
        txs=transactions,
    )


def _pass_through(people_in: int, people_out: int) -> tuple[Callable, Callable]:
    """Amounts for a ring that forwards what it receives, less a small cut."""
    received: list[float] = []

    def pay_in() -> float:
        received.append(_generate_smurf_amount())
        return received[-1]

    shares: list[float] = []

    def pay_out() -> float:
        if not shares:
            shares.extend(_distribute_amounts(sum(received) * 0.97, people_out))
        return shares.pop()

    return pay_in, pay_out


def _slow_drip(db: Session, start: datetime) -> dict:
    pay_in, pay_out = _pass_through(9, 9)
    return _play(
        db, start, "slow_drip",
        [(9, True, 0, 780, pay_in), (9, False, 800, 300, pay_out)], is_fraud=True,
    )


def _camouflaged(db: Session, start: datetime) -> dict:
    """The classic ring, with every payment sized like ordinary spending."""
    return _play(
        db, start, "camouflaged",
        [
            (9, True, 0, 150, _generate_normal_amount),
            (9, False, 170, 60, _generate_normal_amount),
        ],
        is_fraud=True,
    )


def _trickle(db: Session, start: datetime) -> dict:
    """Built to beat the burst scan: the same ring spread over 55 minutes."""
    pay_in, pay_out = _pass_through(9, 9)
    return _play(
        db, start, "trickle",
        [(9, True, 0, 2_400, pay_in), (9, False, 2_400, 900, pay_out)], is_fraud=True,
    )


def _busy_shop(db: Session, start: datetime) -> dict:
    return _play(
        db, start, "busy_shop",
        [(18, True, 0, 240, _generate_normal_amount)], is_fraud=False,
    )


def _payroll(db: Session, start: datetime) -> dict:
    salary = lambda: round(random.uniform(18_000, 40_000), 2)  # noqa: E731
    return _play(db, start, "payroll", [(18, False, 0, 120, salary)], is_fraud=False)


def _split_bill(db: Session, start: datetime) -> dict:
    """Eight friends repay one person, who pays the restaurant."""
    return _play(
        db, start, "split_bill",
        [
            (8, True, 0, 200, lambda: round(random.uniform(300, 900), 2)),
            (1, False, 210, 20, lambda: round(random.uniform(3_000, 6_000), 2)),
        ],
        is_fraud=False,
    )


def _organiser(db: Session, start: datetime) -> dict:
    """Hard case: someone collects for an event and pays three vendors at once."""
    return _play(
        db, start, "organiser",
        [
            (9, True, 0, 240, lambda: round(random.uniform(800, 1_500), 2)),
            (3, False, 250, 60, lambda: round(random.uniform(2_000, 4_000), 2)),
        ],
        is_fraud=False,
    )


@dataclass(frozen=True)
class Scenario:
    key: str
    label: str
    story: str
    is_fraud: bool
    minutes: float
    build: Callable[[Session, datetime], dict]


def _starting(generate: Callable[..., dict]) -> Callable[[Session, datetime], dict]:
    return lambda db, start: generate(db, start=start)


SCENARIOS: dict[str, Scenario] = {
    scenario.key: scenario
    for scenario in (
        Scenario(
            "standard", "Classic mule ring",
            "Nine victims pay one account, which pays nine accounts straight back out.",
            True, 2.5, _starting(generate_standard_attack),
        ),
        Scenario(
            "minimal_ring", "Small ring",
            "The same ring kept as small as possible: four in, four out.",
            True, 2.0, _starting(generate_minimal_ring_attack),
        ),
        Scenario(
            "diluted_hub", "Split mule",
            "Three mules share the work so that no single account stands out.",
            True, 3.0, _starting(generate_diluted_hub_attack),
        ),
        Scenario(
            "camouflaged", "Ordinary amounts",
            "The classic ring, with every payment sized like everyday spending.",
            True, 4.0, _camouflaged,
        ),
        Scenario(
            "slow_drip", "Slow drip",
            "The same ring stretched over eighteen minutes to look less sudden.",
            True, 18.5, _slow_drip,
        ),
        Scenario(
            "trickle", "Very slow trickle",
            "Stretched over fifty-five minutes. Built to beat this detector.",
            True, 55.0, _trickle,
        ),
        Scenario(
            "busy_shop", "Busy shop",
            "Eighteen customers pay one shop in four minutes. Nothing goes out.",
            False, 4.0, _busy_shop,
        ),
        Scenario(
            "payroll", "Payroll run",
            "One employer pays eighteen salaries in two minutes.",
            False, 2.0, _payroll,
        ),
        Scenario(
            "split_bill", "Split dinner bill",
            "Eight friends pay one person back, who pays the restaurant.",
            False, 4.0, _split_bill,
        ),
        Scenario(
            "organiser", "Event organiser",
            "Nine people chip in, three vendors get paid. The hardest innocent case.",
            False, 5.5, _organiser,
        ),
    )
}
