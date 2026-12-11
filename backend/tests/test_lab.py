"""Attack Lab: what it stages, what it reports, and who may run it."""

from __future__ import annotations

from datetime import datetime, timedelta

import pytest
from sqlalchemy.orm import sessionmaker

from app.api import lab
from app.simulation.generator import generate_offline_trace, set_simulation_seed
from tests.test_auth import auth_env, bearer, login  # noqa: F401  (fixture)


@pytest.mark.parametrize(
    ("username", "scenario", "status"),
    [("analyst", "standard", 403), ("admin", "no-such-scenario", 404)],
)
def test_run_is_admin_only_and_validated(auth_env, username, scenario, status):  # noqa: F811
    client, _ = auth_env
    response = client.post(
        "/api/lab/run",
        json={"scenario": scenario},
        headers=bearer(login(client, username)),
    )
    assert response.status_code == status


@pytest.mark.parametrize(
    ("scenario", "verdict"), [("standard", "caught"), ("busy_shop", "left_alone")]
)
def test_a_run_reports_what_the_detector_did(db_session, monkeypatch, scenario, verdict):
    generate_offline_trace(
        db_session, n_steps=1800, seed=5, include_attacks=False,
        start_time=datetime.now() - timedelta(hours=1),
    )
    set_simulation_seed(None)
    monkeypatch.setattr(lab, "SessionLocal", sessionmaker(bind=db_session.get_bind()))

    run, messages = lab._stage(scenario)

    assert run.verdict == verdict
    assert len(run.payments) == 18
    assert bool(run.reason) == (verdict == "caught")
    # One live-feed message per payment, plus one per alert raised.
    assert len(messages) >= 18 + len(run.flagged)
