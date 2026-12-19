"""Reproducible AI Data & Knowledge Pipeline (Assessment 05 AI Extension).

Features:
- Typed Pydantic ingestion & validation
- Text normalization & control-character stripping
- SHA-256 content deduplication
- Sliding-window overlapping chunking
- Deterministic local embedding generator (swappable with OpenAI-compatible API)
- Resumable checkpoint state (safe retries after partial failures or throttling)
- Observability stats (processed, skipped duplicates, quarantined, retried)
"""
from __future__ import annotations

import hashlib
import json
import math
import re
from pathlib import Path
from typing import Callable

from pydantic import ValidationError

from .models import KnowledgeChunk, KnowledgeDocument

EMBEDDING_VERSION = "det-v1"


def normalize_text(text: str) -> str:
    text = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def sha256_hex(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def chunk_text(text: str, chunk_size_words: int = 80, overlap_words: int = 16) -> list[str]:
    words = text.split()
    if not words:
        return []
    if len(words) <= chunk_size_words:
        return [" ".join(words)]
    step = max(1, chunk_size_words - overlap_words)
    chunks: list[str] = []
    for start in range(0, len(words), step):
        piece = " ".join(words[start : start + chunk_size_words])
        chunks.append(piece)
        if start + chunk_size_words >= len(words):
            break
    return chunks


def deterministic_embed(text: str, dims: int = 64) -> list[float]:
    vec = [0.0] * dims
    tokens = [t for t in re.sub(r"[^a-z0-9\s]", " ", text.lower()).split() if len(t) > 1]
    for tok in tokens:
        h = 2166136261
        for ch in tok:
            h ^= ord(ch)
            h = (h * 16777619) & 0xFFFFFFFF
        vec[h % dims] += 1.0
    norm = math.sqrt(sum(v * v for v in vec)) or 1.0
    return [round(v / norm, 5) for v in vec]


def run_knowledge_pipeline(
    input_jsonl: str | Path,
    output_jsonl: str | Path,
    checkpoint_path: str | Path | None = None,
    embed_fn: Callable[[str], list[float]] | None = None,
    max_retries: int = 2,
) -> dict:
    """Ingest JSONL documents into validated, deduplicated, embedded chunks with checkpoint resume."""
    src = Path(input_jsonl)
    out = Path(output_jsonl)
    out.parent.mkdir(parents=True, exist_ok=True)
    embedder = embed_fn or deterministic_embed

    ckpt_file = Path(checkpoint_path) if checkpoint_path else None
    processed_hashes: set[str] = set()
    if ckpt_file and ckpt_file.exists():
        data = json.loads(ckpt_file.read_text(encoding="utf-8"))
        processed_hashes = set(data.get("processed_hashes", []))

    stats = {
        "input_rows": 0,
        "indexed_documents": 0,
        "emitted_chunks": 0,
        "skipped_duplicates": 0,
        "skipped_empty": 0,
        "quarantined_malformed": 0,
        "retries": 0,
        "embedding_version": EMBEDDING_VERSION,
    }

    mode = "a" if (ckpt_file and ckpt_file.exists() and out.exists()) else "w"
    with src.open("r", encoding="utf-8") as fin, out.open(mode, encoding="utf-8") as fout:
        for line in fin:
            stripped = line.strip()
            if not stripped:
                stats["skipped_empty"] += 1
                continue
            stats["input_rows"] += 1
            try:
                raw = json.loads(stripped)
                doc = KnowledgeDocument.model_validate(raw)
            except (json.JSONDecodeError, ValidationError):
                stats["quarantined_malformed"] += 1
                continue

            norm_content = normalize_text(doc.content)
            if not norm_content:
                stats["skipped_empty"] += 1
                continue

            content_hash = sha256_hex(f"{doc.org_id}:{doc.id}:{norm_content}")
            if content_hash in processed_hashes:
                stats["skipped_duplicates"] += 1
                continue

            pieces = chunk_text(f"{normalize_text(doc.title)}. {norm_content}")
            emitted_for_doc: list[str] = []
            success = False
            for idx, piece in enumerate(pieces):
                embedding = None
                for attempt in range(max_retries + 1):
                    try:
                        embedding = embedder(piece)
                        break
                    except Exception:
                        stats["retries"] += 1
                        if attempt >= max_retries:
                            embedding = None
                if embedding is None:
                    success = False
                    break
                chunk = KnowledgeChunk(
                    chunk_id=f"{doc.org_id}:{doc.id}:{idx}",
                    org_id=doc.org_id,
                    source_id=doc.id,
                    source_type=doc.source_type,
                    chunk_index=idx,
                    content=piece,
                    content_hash=content_hash,
                    token_count=len(piece.split()),
                    embedding_version=EMBEDDING_VERSION,
                    embedding=embedding,
                    allowed_roles=doc.allowed_roles,
                )
                emitted_for_doc.append(chunk.model_dump_json())
                success = True

            if not success:
                stats["quarantined_malformed"] += 1
                continue

            for row_json in emitted_for_doc:
                fout.write(row_json + "\n")
            processed_hashes.add(content_hash)
            stats["indexed_documents"] += 1
            stats["emitted_chunks"] += len(emitted_for_doc)

            if ckpt_file:
                ckpt_file.parent.mkdir(parents=True, exist_ok=True)
                ckpt_file.write_text(
                    json.dumps({"processed_hashes": sorted(processed_hashes), "embedding_version": EMBEDDING_VERSION}, indent=2),
                    encoding="utf-8",
                )

    return stats
