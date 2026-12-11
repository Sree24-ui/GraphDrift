"""Attack Lab: stage a known situation, run the detector, report what it did."""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta
from time import perf_counter
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import or_, select

from app.api.deps import get_current_admin, get_current_user
from app.api.websocket import (
    build_alert_message,
    build_transaction_message,
    live_feed_manager,
)
from app.db import SessionLocal
from app.detection.fusion import run_detection_cycle
from app.models import Alert, Transaction, User
from app.simulation.scenarios import SCENARIOS

router = APIRouter(
    prefix="/api/lab", tags=["lab"], dependencies=[Depends(get_current_user)]
)

Verdict = Literal["caught", "missed", "left_alone", "false_alarm"]


class ScenarioInfo(BaseModel):
    key: str
    label: str
    story: str
    is_fraud: bool
    minutes: float


class LabPayment(BaseModel):
    at: datetime
    sender: str
    receiver: str
    amount: float


class LabRun(BaseModel):
    scenario: ScenarioInfo
    verdict: Verdict
    hubs: list[str]
    members: list[str]
    flagged: list[str]
    reason: str | None
    ring_id: str | None
    detection_ms: float
    payments: list[LabPayment]


class LabRequest(BaseModel):
    scenario: str


def _info(key: str) -> ScenarioInfo:
    scenario = SCENARIOS[key]
    return ScenarioInfo(
        key=key,
        label=scenario.label,
        story=scenario.story,
        is_fraud=scenario.is_fraud,
        minutes=scenario.minutes,
    )


@router.get("/scenarios", response_model=list[ScenarioInfo])
def list_scenarios() -> list[ScenarioInfo]:
    return [_info(key) for key in SCENARIOS]


def _stage(key: str) -> tuple[LabRun, list[dict]]:
    scenario = SCENARIOS[key]
    with SessionLocal() as db:
        # Backdated so the last payment has just happened: the detector sees the
        # whole situation now instead of in `minutes` minutes' time.
        instance = scenario.build(
            db, datetime.now() - timedelta(minutes=scenario.minutes)
        )
        db.commit()

        started = perf_counter()
        actions, _ = run_detection_cycle(
            db, as_of=datetime.now(), return_diagnostics=True
        )
        detection_ms = (perf_counter() - started) * 1000

        # Every account in a scenario is new, so any alert on one is from this run.
        hubs, members = instance["hubs"], instance["members"]
        alerts = {
            alert.account_id: alert
            for alert in db.scalars(select(Alert).where(Alert.account_id.in_(members)))
        }
        hub_alert = next((alerts[hub] for hub in hubs if hub in alerts), None)
        payments = db.scalars(
            select(Transaction)
            .where(
                or_(Transaction.sender_id.in_(hubs), Transaction.receiver_id.in_(hubs))
            )
            .order_by(Transaction.timestamp, Transaction.id)
        ).all()
        if scenario.is_fraud:
            verdict: Verdict = "caught" if hub_alert else "missed"
        else:
            verdict = "false_alarm" if alerts else "left_alone"
        run = LabRun(
            scenario=_info(key),
            verdict=verdict,
            hubs=hubs,
            members=members,
            flagged=sorted(alerts),
            reason=(hub_alert.feature_breakdown or {}).get("primary_reason")
            if hub_alert
            else None,
            ring_id=hub_alert.ring_id if hub_alert else None,
            detection_ms=detection_ms,
            payments=[
                LabPayment(
                    at=tx.timestamp,
                    sender=tx.sender_id,
                    receiver=tx.receiver_id,
                    amount=tx.amount,
                )
                for tx in payments
            ],
        )
        messages = [build_transaction_message(tx) for tx in payments] + [
            build_alert_message(action.alert, action.action) for action in actions
        ]
        return run, messages


@router.post("/run", response_model=LabRun)
async def run_scenario(
    body: LabRequest, _: User = Depends(get_current_admin)
) -> LabRun:
    if body.scenario not in SCENARIOS:
        raise HTTPException(status_code=404, detail="Unknown scenario")
    run, messages = await asyncio.to_thread(_stage, body.scenario)
    for message in messages:
        await live_feed_manager.broadcast(message)
    return run
