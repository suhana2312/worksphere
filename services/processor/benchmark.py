"""Memory & throughput benchmark for streaming processor (Assessment 05)."""
from __future__ import annotations

import json
import tempfile
import time
import tracemalloc
from pathlib import Path

from worksphere_processor.streaming import stream_activity_report


def run_benchmark(num_rows: int = 25_000) -> dict:
    with tempfile.TemporaryDirectory() as tmp:
        src = Path(tmp) / "large_export.jsonl"
        with src.open("w", encoding="utf-8") as fh:
            for i in range(num_rows):
                status = "done" if i % 3 == 0 else ("blocked" if i % 11 == 0 else "in_progress")
                fh.write(
                    json.dumps(
                        {
                            "org_id": f"org-{i % 5}",
                            "task_key": f"TSK-{i}",
                            "assignee": f"user-{i % 20}",
                            "status": status,
                            "priority": "high" if i % 4 == 0 else "medium",
                            "event_time": "2026-12-10T10:00:00Z",
                            "due_date": "2026-12-15T00:00:00Z",
                            "cycle_hours": 12.5 if status == "done" else None,
                        }
                    )
                    + "\n"
                )

        tracemalloc.start()
        t0 = time.perf_counter()
        report = stream_activity_report(src)
        elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)
        _curr, peak_bytes = tracemalloc.get_traced_memory()
        tracemalloc.stop()
        return {
            "rows": num_rows,
            "valid_rows": report["totals"]["valid_rows"],
            "elapsed_ms": elapsed_ms,
            "rows_per_sec": round(num_rows / max(elapsed_ms / 1000, 0.001)),
            "peak_memory_mb": round(peak_bytes / (1024 * 1024), 2),
        }


if __name__ == "__main__":
    print(json.dumps(run_benchmark(25_000), indent=2))
