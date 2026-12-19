from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path

import pytest

from worksphere_processor.knowledge_pipeline import chunk_text, run_knowledge_pipeline
from worksphere_processor.streaming import stream_activity_report

DATA_DIR = Path(__file__).resolve().parent.parent / "data"


def test_streaming_activity_report_handles_duplicates_and_malformed(tmp_path: Path):
    json_out = tmp_path / "report.json"
    csv_out = tmp_path / "assignees.csv"
    report = stream_activity_report(
        DATA_DIR / "sample_activity.v1.jsonl",
        json_out=json_out,
        csv_out=csv_out,
        as_of=datetime(2026, 12, 19, tzinfo=timezone.utc),
    )
    assert report["totals"]["valid_rows"] == 4
    assert report["totals"]["duplicate_events"] == 1
    assert report["totals"]["malformed_rows"] == 2
    assert report["organizations"]["acme"]["overdue"] == 2
    assert report["organizations"]["acme"]["avg_cycle_hours"] == 14.5
    assert json_out.exists() and csv_out.exists()


def test_streaming_missing_file_raises():
    with pytest.raises(FileNotFoundError):
        stream_activity_report("does_not_exist.jsonl")


def test_chunk_text_overlap():
    words = " ".join(f"w{i}" for i in range(150))
    chunks = chunk_text(words, chunk_size_words=60, overlap_words=15)
    assert len(chunks) >= 3
    assert chunks[0].split()[-1] in chunks[1].split()


def test_knowledge_pipeline_dedup_malformed_and_checkpoint_resume(tmp_path: Path):
    out_file = tmp_path / "chunks.jsonl"
    ckpt_file = tmp_path / "checkpoint.json"

    first = run_knowledge_pipeline(DATA_DIR / "sample_knowledge.v1.jsonl", out_file, ckpt_file)
    assert first["indexed_documents"] == 3
    assert first["skipped_duplicates"] == 1
    assert first["skipped_empty"] == 1
    assert first["quarantined_malformed"] == 1

    # Re-running with same checkpoint must be idempotent (0 new docs!)
    second = run_knowledge_pipeline(DATA_DIR / "sample_knowledge.v1.jsonl", out_file, ckpt_file)
    assert second["indexed_documents"] == 0
    assert second["skipped_duplicates"] == 4


def test_knowledge_pipeline_retries_transient_embedding_failure(tmp_path: Path):
    calls = {"n": 0}

    def flaky_embed(text: str) -> list[float]:
        calls["n"] += 1
        if calls["n"] == 1:
            raise RuntimeError("429 provider throttling")
        return [0.1, 0.2, 0.3]

    src = tmp_path / "one.jsonl"
    src.write_text('{"id":"T1","org_id":"acme","title":"Hi","content":"Retry test document"}\n', encoding="utf-8")
    stats = run_knowledge_pipeline(src, tmp_path / "out.jsonl", embed_fn=flaky_embed, max_retries=2)
    assert stats["indexed_documents"] == 1
    assert stats["retries"] == 1
