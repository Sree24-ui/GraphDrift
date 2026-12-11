"""One bad client must not take the live feed away from everyone else."""

import asyncio

from app.api import websocket as ws


class FakeSocket:
    def __init__(self, reads: bool) -> None:
        self.reads, self.received, self.closed = reads, [], False

    async def send_text(self, payload: str) -> None:
        if not self.reads:
            await asyncio.Event().wait()
        self.received.append(payload)

    async def close(self, code: int) -> None:
        self.closed = True


def test_a_client_that_stops_reading_is_dropped(monkeypatch):
    monkeypatch.setattr(ws, "SEND_TIMEOUT_SECONDS", 0.05)
    manager = ws.ConnectionManager()
    stalled, healthy = FakeSocket(reads=False), FakeSocket(reads=True)
    manager._connections = {stalled, healthy}

    async def run() -> None:
        for n in range(3):
            await manager.broadcast({"n": n})
        await asyncio.sleep(0)

    asyncio.run(asyncio.wait_for(run(), 2))
    assert len(healthy.received) == 3
    assert manager._connections == {healthy}
    assert stalled.closed
