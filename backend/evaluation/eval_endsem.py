#!/usr/bin/env python3
"""Mid-semester detector versus end-semester detector, on the same data.

* mid-sem = multi-scale fusion + peripheral cascade (``enable_burst_scan: false``)
* end-sem = burst scan (``app/detection/burst.py``)

The five published seeds were not used while building the burst scan; it was
developed on seeds 11-15. Writes evaluation/data/endsem_eval.json.

    python -m evaluation.generate_multi_seed_snapshots
    python -m evaluation.generate_adversarial_snapshot
    python -m evaluation.eval_endsem
"""

from __future__ import annotations

import json
import statistics
import tempfile
from datetime import datetime, timedelta
from pathlib import Path

from app.detection.burst import burst_accounts, find_bursts
from app.detection.features import WINDOW_MINUTES, get_active_accounts
from app.detection.fusion import compute_fused_scores_multiscale
from app.detection.structural_pass import score_peripheral_accounts
from app.simulation.generator import generate_offline_trace, set_simulation_seed
from app.simulation.scenarios import SCENARIOS
from evaluation.db import init_eval_db
from evaluation.generate_adversarial_snapshot import CATALOG_PATH
from evaluation.generate_multi_seed_snapshots import SEEDS, SNAPSHOT_DIR
from evaluation.metrics import compute_metrics
from evaluation.run_eval import ground_truth_accounts, max_timestamp

REPORT = Path(__file__).parent / "data" / "endsem_eval.json"
WINDOW = timedelta(minutes=WINDOW_MINUTES)
START = datetime(2026, 8, 16, 12, 0, 0)
BACKGROUND_STEPS = 2_250  # 75 minutes at one payment every 2 s
SCENARIO_RUNS = 10


def mid_sem(db, as_of: datetime, since: datetime | None = None) -> set[str]:
    hubs = {row["account_id"] for row in compute_fused_scores_multiscale(db, as_of)}
    spokes = score_peripheral_accounts(db, as_of, WINDOW_MINUTES, hubs)
    return hubs | {row["account_id"] for row in spokes}


def end_sem(db, as_of: datetime, since: datetime | None = None) -> set[str]:
    return burst_accounts(find_bursts(db, as_of), since)


DETECTORS = {"mid_sem": mid_sem, "end_sem": end_sem}


def headline() -> dict:
    """Same accounts, same labels and same metrics as the published hybrid row."""
    rows = {name: [] for name in DETECTORS}
    for seed in SEEDS:
        db = init_eval_db(SNAPSHOT_DIR / f"multiseed_seed{seed}.db")()
        as_of = max_timestamp(db)
        active = set(get_active_accounts(db, as_of, WINDOW_MINUTES))
        fraud = ground_truth_accounts(db, as_of, window_minutes=WINDOW_MINUTES) & active
        for name, detect in DETECTORS.items():
            flagged = detect(db, as_of, as_of - WINDOW)
            rows[name].append({"seed": seed, **compute_metrics(fraud, flagged, active).as_dict()})
        db.close()
    return {
        name: {
            "per_seed": per_seed,
            **{
                metric: {
                    "mean": statistics.mean(row[metric] for row in per_seed),
                    "std": statistics.stdev(row[metric] for row in per_seed),
                }
                for metric in ("precision", "recall", "f1", "fpr")
            },
        }
        for name, per_seed in rows.items()
    }


def adversarial() -> dict:
    """The mid-sem adversarial set, unchanged: caught = any member flagged."""
    catalog = json.loads(CATALOG_PATH.read_text())
    db = init_eval_db(SNAPSHOT_DIR / "adversarial_eval.db")()
    as_of = datetime.fromisoformat(catalog["as_of"])
    flagged = {name: detect(db, as_of) for name, detect in DETECTORS.items()}
    db.close()
    out: dict = {}
    for instance in catalog["instances"]:
        row = out.setdefault(instance["variant"], {"n": 0, "mid_sem": 0, "end_sem": 0})
        row["n"] += 1
        for name in DETECTORS:
            row[name] += bool(set(instance["members"]) & flagged[name])
    return out


def quiet_hour(tmp: Path) -> dict:
    """Accounts flagged when there is no fraud at all. Anything above 0 is noise."""
    counts = {name: [] for name in DETECTORS}
    for seed in SEEDS:
        db = init_eval_db(tmp / f"quiet{seed}.db")()
        generate_offline_trace(
            db, n_steps=BACKGROUND_STEPS, seed=seed, start_time=START, include_attacks=False
        )
        end = max_timestamp(db)
        for back in range(0, 30, 5):
            for name, detect in DETECTORS.items():
                counts[name].append(len(detect(db, end - timedelta(minutes=back))))
        db.close()
    return {name: {"mean": statistics.mean(n), "max": max(n)} for name, n in counts.items()}


def scenarios(tmp: Path) -> dict:
    """Each scenario alone on ordinary traffic, ten times. Flagged = its hub is."""
    out = {}
    for key, scenario in SCENARIOS.items():
        hits = dict.fromkeys(DETECTORS, 0)
        for run in range(SCENARIO_RUNS):
            db = init_eval_db(tmp / f"{key}{run}.db")()
            generate_offline_trace(
                db, n_steps=BACKGROUND_STEPS, seed=500 + run, start_time=START,
                include_attacks=False,
            )
            as_of = max_timestamp(db)
            instance = scenario.build(db, as_of - timedelta(minutes=scenario.minutes))
            db.commit()
            for name, detect in DETECTORS.items():
                hits[name] += bool(set(instance["hubs"]) & detect(db, as_of))
            db.close()
        out[key] = {"is_fraud": scenario.is_fraud, "runs": SCENARIO_RUNS, **hits}
    return out


def main() -> None:
    with tempfile.TemporaryDirectory() as folder:
        report = {
            "headline": headline(),
            "adversarial": adversarial(),
            "quiet_hour": quiet_hour(Path(folder)),
            "scenarios": scenarios(Path(folder)),
        }
    set_simulation_seed(None)
    REPORT.write_text(json.dumps(report, indent=2))
    for name, row in report["headline"].items():
        print(name, *(f"{m}={row[m]['mean']:.3f}±{row[m]['std']:.3f}" for m in ("f1", "precision", "recall", "fpr")))
    for section in ("adversarial", "quiet_hour", "scenarios"):
        print(section)
        for key, row in report[section].items():
            print("  ", key, row)


if __name__ == "__main__":
    main()
