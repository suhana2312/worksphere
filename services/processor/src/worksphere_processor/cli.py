from __future__ import annotations

import argparse
import json

from .knowledge_pipeline import run_knowledge_pipeline
from .streaming import stream_activity_report


def main() -> None:
    parser = argparse.ArgumentParser(prog="worksphere-process")
    sub = parser.add_subparsers(dest="command", required=True)

    p_act = sub.add_parser("activity", help="Stream task-activity CSV/JSONL export into JSON/CSV reports")
    p_act.add_argument("--input", required=True)
    p_act.add_argument("--json-out")
    p_act.add_argument("--csv-out")

    p_kb = sub.add_parser("knowledge", help="Run resumable AI knowledge ingestion pipeline")
    p_kb.add_argument("--input", required=True)
    p_kb.add_argument("--output", required=True)
    p_kb.add_argument("--checkpoint")

    args = parser.parse_args()
    if args.command == "activity":
        report = stream_activity_report(args.input, args.json_out, args.csv_out)
        print(json.dumps(report, indent=2))
    else:
        stats = run_knowledge_pipeline(args.input, args.output, args.checkpoint)
        print(json.dumps(stats, indent=2))


if __name__ == "__main__":
    main()
