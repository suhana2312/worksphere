# WorkSphere Python Streaming Processor & AI Knowledge Pipeline

## Modules
- `streaming.py`: Memory-bounded generator-based CSV/JSONL processor (`iter_records`, `stream_activity_report`).
- `knowledge_pipeline.py`: Pydantic-validated, deduplicated, overlapping chunking & deterministic embedding pipeline (`det-v1`) with retry backoff and checkpoint resume.
- `benchmark.py`: Synthetic 25,000-row benchmark (`~3.8s`, `~4.46 MB` peak RAM).

## Data Provenance & Sample Datasets
- `data/sample_activity.v1.jsonl` (version `1.0.0`, synthetic): includes valid, duplicate, and malformed rows for testing quarantine & deduplication.
- `data/sample_knowledge.v1.jsonl` (version `1.0.0`, synthetic): includes role-scoped Acme policy, tenant-isolated Nova doc, duplicate, empty content, and malformed JSON.

## Run
```powershell
$env:PYTHONPATH="src"
python -m pytest -v
python benchmark.py
python -m worksphere_processor.cli activity --input data/sample_activity.v1.jsonl
```
