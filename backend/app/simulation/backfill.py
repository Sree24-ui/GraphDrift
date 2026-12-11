"""Give a brand-new database an hour of history before the live loops start.

The demo host wipes its disk on every restart, and detection needs a window of
payments to say anything, so without this the dashboard is blank for 15 minutes.
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta

from sqlalchemy import select

from app.constants import (
    SIMULATION_INTERVAL_SECONDS,
    STARTUP_BACKFILL_MINUTES,
    WINDOW_MINUTES,
)
from app.db import SessionLocal
from app.detection.fusion import run_detection_cycle
from app.models import Transaction
from app.simulation.generator import generate_offline_trace

logger = logging.getLogger("graphdrift.simulation")

DETECT_EVERY = timedelta(minutes=WINDOW_MINUTES / 3)


def backfill_history() -> None:
    if STARTUP_BACKFILL_MINUTES <= 0:
        return
    with SessionLocal() as db:
        if db.scalar(select(Transaction.id).limit(1)) is not None:
            return
        now = datetime.now()
        start = now - timedelta(minutes=STARTUP_BACKFILL_MINUTES)
        generate_offline_trace(
            db,
            n_steps=int(STARTUP_BACKFILL_MINUTES * 60 / SIMULATION_INTERVAL_SECONDS),
            seed=None,
            start_time=start,
        )
        as_of = start + timedelta(minutes=WINDOW_MINUTES)
        while as_of <= now:
            run_detection_cycle(db, as_of=as_of)
            as_of += DETECT_EVERY
        logger.info("history_backfilled", extra={"event": "history_backfilled"})
