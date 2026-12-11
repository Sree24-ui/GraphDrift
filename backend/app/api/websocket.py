import asyncio
import json
import time
from contextlib import suppress
from datetime import datetime

from fastapi import (
    APIRouter,
    Depends,
    WebSocket,
    WebSocketDisconnect,
    status,
)
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import get_db, user_from_token
from app.constants import (
    DETECTION_CYCLE_INTERVAL_SECONDS,
    METRICS_BROADCAST_INTERVAL_SECONDS,
)
from app.db import SessionLocal
from app.detection.community import build_graph
from app.detection.fusion import latest_fused_scores
from app.models import Alert, Transaction
from app.security import decode_access_token

router = APIRouter(tags=["websocket"])

_last_cycle_peak_fused_score: float = 0.0

# Browsers cannot set headers on a WebSocket handshake, but they can offer
# subprotocols. The client offers ["bearer", <token>]; in the URL the token
# would be written to every access log along the way.
BEARER_SUBPROTOCOL = "bearer"
SEND_TIMEOUT_SECONDS = 2.0


def _offered_token(websocket: WebSocket) -> str | None:
    offered = websocket.scope.get("subprotocols") or []
    return offered[1] if len(offered) == 2 and offered[0] == BEARER_SUBPROTOCOL else None


def _iso_timestamp(value: datetime | None = None) -> str:
    return (value or datetime.now()).isoformat()


class ConnectionManager:
    def __init__(self) -> None:
        self._connections: set[WebSocket] = set()
        self._closing: set[asyncio.Task] = set()

    async def connect(self, websocket: WebSocket) -> None:
        await websocket.accept(subprotocol=BEARER_SUBPROTOCOL)
        self._connections.add(websocket)

    def disconnect(self, websocket: WebSocket) -> None:
        self._connections.discard(websocket)

    @property
    def connection_count(self) -> int:
        return len(self._connections)

    async def broadcast(self, message: dict) -> None:
        """Send to every client at once, dropping any that has stopped reading.

        A client that is connected but not reading (a sleeping laptop, a dead
        phone link) blocks its own send forever. Sent one at a time with no
        limit, it froze the feed for everyone and the simulator with it.
        """
        payload = json.dumps(message, default=str)

        async def send(websocket: WebSocket) -> None:
            try:
                await asyncio.wait_for(websocket.send_text(payload), SEND_TIMEOUT_SECONDS)
            except Exception:
                self.disconnect(websocket)
                # Closed in the background, since that can stall too. The
                # browser reconnects when it comes back.
                task = asyncio.create_task(self._close(websocket))
                self._closing.add(task)
                task.add_done_callback(self._closing.discard)

        await asyncio.gather(*map(send, list(self._connections)))

    @staticmethod
    async def _close(websocket: WebSocket) -> None:
        with suppress(Exception):
            await websocket.close(code=status.WS_1013_TRY_AGAIN_LATER)


live_feed_manager = ConnectionManager()


def set_last_cycle_peak_fused_score(score: float) -> None:
    global _last_cycle_peak_fused_score
    _last_cycle_peak_fused_score = score


def collect_live_metrics(db: Session) -> dict:
    as_of = datetime.now()
    graph = build_graph(db, as_of)
    fused_results = latest_fused_scores(db, as_of)
    current_peak = max(
        (float(row["fused_score"]) for row in fused_results),
        default=0.0,
    )
    peak_fused_score = max(current_peak, _last_cycle_peak_fused_score)

    active_alert_count = (
        db.scalar(
            select(func.count()).select_from(Alert).where(
                Alert.status.in_(["new", "reviewing"])
            )
        )
        or 0
    )

    return {
        "active_node_count": graph.number_of_nodes(),
        "live_edge_count": graph.number_of_edges(),
        "peak_fused_score": peak_fused_score,
        "active_alert_count": active_alert_count,
    }


def build_transaction_message(tx: Transaction) -> dict:
    return {
        "type": "transaction",
        "timestamp": _iso_timestamp(tx.timestamp),
        "data": {
            "id": tx.id,
            "sender": tx.sender_id,
            "receiver": tx.receiver_id,
            "amount": tx.amount,
            "timestamp": tx.timestamp.isoformat(),
        },
    }


def build_alert_message(alert: Alert, action: str) -> dict:
    return {
        "type": "alert",
        "timestamp": _iso_timestamp(),
        "data": {
            "action": action,
            "id": alert.id,
            "account_id": alert.account_id,
            "risk_score": alert.risk_score,
            "confidence": alert.confidence,
            "pattern_type": alert.pattern_type,
            "status": alert.status,
            "detected_at": alert.detected_at.isoformat(),
            "ring_id": alert.ring_id,
        },
    }


def build_metrics_message(metrics: dict) -> dict:
    return {
        "type": "metrics_update",
        "timestamp": _iso_timestamp(),
        "data": metrics,
    }


async def broadcast_metrics() -> None:
    def _collect() -> dict:
        db = SessionLocal()
        try:
            return collect_live_metrics(db)
        finally:
            db.close()

    metrics = await asyncio.to_thread(_collect)
    await live_feed_manager.broadcast(build_metrics_message(metrics))


def _session_expiry(token: str | None, db: Session) -> float | None:
    """Expiry timestamp of a valid session token, else None.

    Always releases the DB connection: the socket may stay open for hours, and
    holding a pooled connection per socket exhausted the pool at 15 clients and
    froze the whole server on the 16th handshake.
    """
    try:
        if user_from_token(token, db) is None:
            return None
        return float(decode_access_token(token)["exp"])
    finally:
        db.close()


@router.websocket("/ws/live-feed")
async def live_feed(
    websocket: WebSocket,
    db: Session = Depends(get_db),
) -> None:
    # The same JWT the REST client sends as a bearer header. Checking it is
    # blocking DB work, so keep it off the event loop.
    expires_at = await asyncio.to_thread(_session_expiry, _offered_token(websocket), db)
    if expires_at is None:
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return
    await live_feed_manager.connect(websocket)
    try:
        while True:
            # The token is only presented at the handshake, so enforce its
            # expiry here; otherwise an expired session keeps streaming.
            remaining = expires_at - time.time()
            if remaining <= 0:
                raise TimeoutError
            await asyncio.wait_for(websocket.receive_text(), timeout=remaining)
    except TimeoutError:
        live_feed_manager.disconnect(websocket)
        await websocket.close(
            code=status.WS_1008_POLICY_VIOLATION, reason="session expired"
        )
    except WebSocketDisconnect:
        pass
    finally:
        live_feed_manager.disconnect(websocket)
