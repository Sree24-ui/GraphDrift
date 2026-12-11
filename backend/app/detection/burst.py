"""
Layer 3: burst scan statistic (scale-free mule-ring detection).

Layers 1 and 2 rank accounts inside a fixed window and flag a fixed share of
them, so a short burst inside a long window is out-ranked by merely busy
accounts (``straddle_60``), and some share is always flagged even when nothing
is wrong. This layer asks a different question of every account: *how unlikely
is its busiest interval if payments arrived at their normal rate?*

For each pair of interval lengths in ``BURST_SCALES_MINUTES`` (collecting may take
longer than paying out) two windows slide over the account's payments, counting
distinct payers (``k_in``) and distinct payees (``k_out``). Under the null both are Poisson at the account's own rate outside
the interval, floored at the population rate. A mule ring needs **both** legs at
once, which is what separates it from a busy shop (in only) or a payroll run
(out only). The joint tail probability, multiplied by how many intervals were
tried, is the burst's *expected false alarms*: the number of bursts this extreme
that chance alone would produce in one full scan. That number is the threshold.

Amounts never affect whether a burst is found; they only prune incidental
payments from the ring's member list.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from collections.abc import Iterable
from datetime import datetime, timedelta
from math import exp, log, log10

from scipy.special import pdtrc
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.constants import (
    BURST_LEG_SIGNIFICANCE,
    BURST_MAX_EXPECTED_FALSE_ALARMS,
    BURST_MIN_COUNTERPARTIES,
    BURST_MIN_FLOW_SHARE,
    BURST_SCALES_MINUTES,
    GDI_MAX,
    SECONDARY_WINDOW_MINUTES,
)
from app.models import Transaction

# (sender, receiver, amount, timestamp)
Payment = tuple[str, str, float, datetime]
_TINY = 1e-300


def find_bursts(db: Session, as_of: datetime) -> list[dict]:
    """Scan the long window ending at ``as_of``."""
    start = as_of - timedelta(minutes=SECONDARY_WINDOW_MINUTES)
    payments = db.execute(
        select(
            Transaction.sender_id,
            Transaction.receiver_id,
            Transaction.amount,
            Transaction.timestamp,
        )
        .where(Transaction.timestamp >= start, Transaction.timestamp <= as_of)
        .order_by(Transaction.timestamp, Transaction.id)
    ).all()
    return scan_bursts(payments, SECONDARY_WINDOW_MINUTES)


def burst_accounts(bursts: Iterable[dict], since: datetime | None = None) -> set[str]:
    """Everyone in ``bursts``; with ``since``, only through payments at or after it."""
    accounts: set[str] = set()
    for burst in bursts:
        for payment in burst["payments"]:
            if since is None or payment["at"] >= since:
                accounts |= {burst["hub_account_id"], payment["account_id"]}
    return accounts


def burst_risk_score(expected_false_alarms: float) -> float:
    """Map "how surprising" onto the 0-5 risk scale the rest of the app uses."""
    strength = -log10(max(expected_false_alarms, _TINY))
    return GDI_MAX * strength / (1.0 + strength)


def _tail(count: int, expected: float) -> float:
    """P(Poisson(expected) >= count)."""
    if count <= 0:
        return 1.0
    return float(pdtrc(count - 1, expected))


def _material(totals: dict[str, float]) -> dict[str, float]:
    """Drop counterparties carrying a negligible share of the leg's money."""
    floor = sum(totals.values()) * BURST_MIN_FLOW_SHARE
    return {account: amount for account, amount in totals.items() if amount >= floor}


def scan_bursts(payments: Iterable[Payment], window_minutes: float) -> list[dict]:
    """Every significant burst in ``payments``, most significant first.

    ``payments`` must be in time order.
    """
    rows = list(payments)
    if not rows:
        return []

    by_account: dict[str, list[tuple[datetime, bool, str, float]]] = defaultdict(list)
    for sender, receiver, amount, at in rows:
        if sender == receiver:
            continue
        by_account[receiver].append((at, True, sender, amount))
        by_account[sender].append((at, False, receiver, amount))

    # A system that has only been running ten minutes has ten minutes of
    # evidence; dividing by the full window would understate every rate.
    observed = (rows[-1][3] - rows[0][3]).total_seconds() / 60.0
    span = min(float(window_minutes), max(observed, min(BURST_SCALES_MINUTES)))
    population_rate = len(rows) / (len(by_account) * span)
    scales = [scale for scale in BURST_SCALES_MINUTES if scale <= span]
    intervals = sum(span / scales[j] for i in range(len(scales)) for j in range(i + 1))
    tests = len(by_account) * intervals

    bursts = []
    for account, events in by_account.items():
        senders = {who for _, incoming, who, _ in events if incoming}
        receivers = {who for _, incoming, who, _ in events if not incoming}
        if min(len(senders), len(receivers)) < BURST_MIN_COUNTERPARTIES:
            continue
        # One account can run several rings in an hour: after each find, search
        # what is left on either side of it.
        pending = [(0, len(events))]
        while pending:
            start, stop = pending.pop()
            best = _best_interval(events, start, stop, scales, span, population_rate)
            if best is None:
                continue
            log_p, first, last = best
            expected_false = exp(min(log_p + log(tests), 700.0))
            if expected_false > BURST_MAX_EXPECTED_FALSE_ALARMS:
                continue
            bursts.append(_describe(account, events[first : last + 1], expected_false))
            pending += [(start, first), (last + 1, stop)]
    bursts.sort(key=lambda row: (row["expected_false_alarms"], row["hub_account_id"]))
    return bursts


def _distinct_in_window(events, start: int, stop: int, scale: float, incoming: bool):
    """For each event i: (distinct counterparties, payments, first index) on one
    leg over the ``scale`` minutes ending at event i."""
    width = timedelta(minutes=scale)
    seen: Counter[str] = Counter()
    payments, first, out = 0, start, []
    for last in range(start, stop):
        at, is_in, who, _ = events[last]
        if is_in is incoming:
            seen[who] += 1
            payments += 1
        while at - events[first][0] > width:
            _, was_in, old, _ = events[first]
            if was_in is incoming:
                payments -= 1
                seen[old] -= 1
                if not seen[old]:
                    del seen[old]
            first += 1
        out.append((len(seen), payments, first))
    return out


def _best_interval(events, start, stop, scales, span, population_rate):
    """(log p, first, last) of the least likely collect-then-pay-out run, or None.

    Both legs end together, but the collecting leg may be longer: a slow ring
    gathers money over twenty minutes and empties the account in five.
    """
    total_in = sum(1 for event in events if event[1])
    total_out = len(events) - total_in

    def leg(scale, incoming, total):
        rows = []
        for distinct, payments, first in _distinct_in_window(
            events, start, stop, scale, incoming
        ):
            if distinct < BURST_MIN_COUNTERPARTIES:
                rows.append(None)
                continue
            own_rate = (total - payments) / max(span - scale, scale)
            p = _tail(distinct, scale * max(population_rate, own_rate))
            rows.append((log(max(p, _TINY)), first) if p <= BURST_LEG_SIGNIFICANCE else None)
        return rows

    collect = [leg(scale, True, total_in) for scale in scales]
    pay_out = [leg(scale, False, total_out) for scale in scales]
    best = None
    for long, incoming in enumerate(collect):
        for outgoing in pay_out[: long + 1]:
            for offset, (into, out_of) in enumerate(zip(incoming, outgoing)):
                if into is None or out_of is None:
                    continue
                log_p = into[0] + out_of[0]
                if best is None or log_p < best[0]:
                    best = (log_p, into[1], start + offset)
    return best


def _describe(account: str, events, expected_false: float) -> dict:
    paid_in: dict[str, float] = defaultdict(float)
    paid_out: dict[str, float] = defaultdict(float)
    for _, incoming, who, amount in events:
        (paid_in if incoming else paid_out)[who] += amount
    senders, receivers = _material(paid_in), _material(paid_out)
    total_in, total_out = sum(senders.values()), sum(receivers.values())
    return {
        "hub_account_id": account,
        "expected_false_alarms": expected_false,
        "started_at": events[0][0],
        "ended_at": events[-1][0],
        "senders": sorted(senders),
        "receivers": sorted(receivers),
        "amount_in": round(total_in, 2),
        "amount_out": round(total_out, 2),
        "payments": [
            {"at": at, "incoming": incoming, "account_id": who, "amount": amount}
            for at, incoming, who, amount in events
            if who in (senders if incoming else receivers)
        ],
    }
