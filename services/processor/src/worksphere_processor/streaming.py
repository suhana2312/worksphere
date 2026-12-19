"""Memory-bounded streaming CSV/JSONL processor (Assessment 05).

Reads arbitrarily large task-activity exports row-by-row via generators,
quarantines malformed rows safely, calculates per-tenant productivity and
overdue metrics in O(number_of_orgs + number_of_assignees) memory, and emits
JSON + CSV summary reports.
"""
from __future__ import annotations

import csv
import json
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator

from pydantic import ValidationError

from .models import ActivityRecord


def iter_records(input_path: Path) -> Iterator[tuple[int, ActivityRecord | None, str | None]]:
    """Yield (line_number, parsed_record, error_reason) without loading file into memory."""
    suffix = input_path.suffix.lower()
    with input_path.open("r", encoding="utf-8", newline="") as fh:
        if suffix == ".csv":
            reader = csv.DictReader(fh)
            for idx, row in enumerate(reader, start=2):
                try:
                    clean = {k: (v if v != "" else None) for k, v in row.items() if k is not None}
                    yield idx, ActivityRecord.model_validate(clean), None
                except ValidationError as exc:
                    yield idx, None, f"validation_error:{len(exc.errors())}_issues"
        else:
            for idx, line in enumerate(fh, start=1):
                stripped = line.strip()
                if not stripped:
                    continue
                try:
                    raw = json.loads(stripped)
                    yield idx, ActivityRecord.model_validate(raw), None
                except (json.JSONDecodeError, ValidationError) as exc:
                    yield idx, None, f"parse_error:{type(exc).__name__}"


def stream_activity_report(
    input_path: str | Path,
    json_out: str | Path | None = None,
    csv_out: str | Path | None = None,
    as_of: datetime | None = None,
) -> dict:
    """Process an export file in streaming mode and return aggregated metrics."""
    src = Path(input_path)
    if not src.exists():
        raise FileNotFoundError(f"Export file not found: {src}")

    now = as_of or datetime.now(timezone.utc)
    if now.tzinfo is None:
        now = now.replace(tzinfo=timezone.utc)

    total_rows = 0
    valid_rows = 0
    malformed_rows = 0
    duplicate_events = 0
    seen_event_keys: set[str] = set()

    by_org: dict[str, dict] = defaultdict(
        lambda: {
            "total": 0,
            "completed": 0,
            "blocked": 0,
            "overdue": 0,
            "cycle_hours_sum": 0.0,
            "cycle_hours_count": 0,
        }
    )
    by_assignee: dict[tuple[str, str], dict] = defaultdict(
        lambda: {"completed": 0, "overdue": 0, "active": 0}
    )
    overdue_tasks: list[dict] = []

    for _line_no, record, error in iter_records(src):
        total_rows += 1
        if error or record is None:
            malformed_rows += 1
            continue

        dedup_key = f"{record.org_id}:{record.task_key}:{record.event_time.isoformat()}:{record.status}"
        if dedup_key in seen_event_keys:
            duplicate_events += 1
            continue
        seen_event_keys.add(dedup_key)

        valid_rows += 1
        org_stat = by_org[record.org_id]
        org_stat["total"] += 1
        assignee_stat = by_assignee[(record.org_id, record.assignee)]

        if record.status == "done":
            org_stat["completed"] += 1
            assignee_stat["completed"] += 1
            if record.cycle_hours is not None:
                org_stat["cycle_hours_sum"] += record.cycle_hours
                org_stat["cycle_hours_count"] += 1
        else:
            assignee_stat["active"] += 1
            if record.status == "blocked":
                org_stat["blocked"] += 1
            if record.due_date is not None:
                due = record.due_date if record.due_date.tzinfo else record.due_date.replace(tzinfo=timezone.utc)
                if due < now:
                    org_stat["overdue"] += 1
                    assignee_stat["overdue"] += 1
                    if len(overdue_tasks) < 200:
                        overdue_tasks.append(
                            {
                                "org_id": record.org_id,
                                "task_key": record.task_key,
                                "assignee": record.assignee,
                                "priority": record.priority,
                                "due_date": due.isoformat(),
                            }
                        )

    org_metrics = {}
    for org_id, s in by_org.items():
        avg_cycle = round(s["cycle_hours_sum"] / s["cycle_hours_count"], 2) if s["cycle_hours_count"] else 0.0
        completion_rate = round((s["completed"] / s["total"]) * 100, 1) if s["total"] else 0.0
        org_metrics[org_id] = {
            "total_events": s["total"],
            "completed": s["completed"],
            "blocked": s["blocked"],
            "overdue": s["overdue"],
            "completion_rate_pct": completion_rate,
            "avg_cycle_hours": avg_cycle,
        }

    report = {
        "schema_version": "1.0.0",
        "generated_at": now.isoformat(),
        "input_file": str(src.name),
        "totals": {
            "total_rows": total_rows,
            "valid_rows": valid_rows,
            "malformed_rows": malformed_rows,
            "duplicate_events": duplicate_events,
        },
        "organizations": org_metrics,
        "overdue_sample": overdue_tasks[:50],
    }

    if json_out:
        out_p = Path(json_out)
        out_p.parent.mkdir(parents=True, exist_ok=True)
        out_p.write_text(json.dumps(report, indent=2), encoding="utf-8")

    if csv_out:
        csv_p = Path(csv_out)
        csv_p.parent.mkdir(parents=True, exist_ok=True)
        with csv_p.open("w", encoding="utf-8", newline="") as fh:
            writer = csv.writer(fh)
            writer.writerow(["org_id", "assignee", "active", "completed", "overdue"])
            for (org_id, assignee), stat in sorted(by_assignee.items()):
                writer.writerow([org_id, assignee, stat["active"], stat["completed"], stat["overdue"]])

    return report
