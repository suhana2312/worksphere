import { Citation } from '@worksphere/shared';
import { query } from '../db/pool';
import { sha256 } from '../lib/crypto';

/** Deterministic 64-dim bag-of-terms embedding (matches seed.ts & services/processor). */
export function deterministicEmbed(text: string, dims = 64): number[] {
  const vec = new Array<number>(dims).fill(0);
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1);
  for (const tok of tokens) {
    let h = 2166136261;
    for (let i = 0; i < tok.length; i++) {
      h ^= tok.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    vec[Math.abs(h) % dims] += 1;
  }
  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0)) || 1;
  return vec.map((v) => Number((v / norm).toFixed(5)));
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (n === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return Math.max(0, Math.min(1, Number((dot / (Math.sqrt(na) * Math.sqrt(nb))).toFixed(4))));
}

/** Hybrid cosine-similarity + PostgreSQL tsvector FTS retrieval, strictly tenant- and role-filtered. */
export async function retrieveAuthorizedChunksHybrid(
  orgId: string,
  role: string,
  userQuery: string,
  limit = 5
): Promise<Citation[]> {
  const qVec = deterministicEmbed(userQuery);
  const chunksRes = await query<{
    source_ref: string;
    content: string;
    title: string;
    source_type: string;
    source_id: string;
    embedding_json: number[];
    fts_rank: number;
  }>(
    `SELECT c.source_ref, c.content, d.title, d.source_type, d.source_id, c.embedding_json,
            ts_rank(c.search_vector, plainto_tsquery('english', $3))::float AS fts_rank
     FROM ai_chunks c
     JOIN ai_documents d ON d.id = c.document_id
     WHERE c.org_id = $1
       AND c.revoked_at IS NULL
       AND d.revoked_at IS NULL
       AND (c.retention_until IS NULL OR c.retention_until > NOW())
       AND (d.retention_until IS NULL OR d.retention_until > NOW())
       AND $2 = ANY(c.allowed_roles)
     ORDER BY c.created_at DESC
     LIMIT 60`,
    [orgId, role, userQuery]
  );

  const terms = userQuery
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 2)
    .slice(0, 8);

  const scored = chunksRes.rows.map((row) => {
    const emb = Array.isArray(row.embedding_json) ? row.embedding_json.map(Number) : [];
    const vecScore = cosineSimilarity(qVec, emb);
    const haystack = `${row.title} ${row.content}`.toLowerCase();
    const lexScore = terms.length > 0 ? terms.filter((t) => haystack.includes(t)).length / terms.length : 0.4;
    const ftsBoost = Math.min(0.25, Number(row.fts_rank || 0));
    const score = Math.min(0.99, Number((0.45 * vecScore + 0.40 * lexScore + ftsBoost).toFixed(3)));
    return {
      sourceType: row.source_type,
      sourceId: row.source_id,
      title: row.title,
      excerpt: row.content.slice(0, 260),
      score,
      verifiedRecord: true,
      _hasSignal: lexScore > 0 || vecScore >= 0.35 || Number(row.fts_rank || 0) > 0,
    };
  });

  return scored
    .filter((s) => s._hasSignal && s.score >= 0.18)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ _hasSignal, ...citation }) => citation);
}

/** Automatically re-index a task document & chunk embedding when source content changes. */
export async function reindexTaskDocument(task: {
  org_id: string;
  task_key: string;
  title: string;
  description: string;
  status: string;
  priority: string;
  deleted_at?: string | null;
}) {
  if (task.deleted_at) {
    await query(
      `UPDATE ai_documents SET revoked_at = NOW(), updated_at = NOW() WHERE org_id = $1 AND source_type = 'task' AND source_id = $2`,
      [task.org_id, task.task_key]
    );
    await query(
      `UPDATE ai_chunks SET revoked_at = NOW() WHERE org_id = $1 AND source_ref = $2`,
      [task.org_id, `task:${task.task_key}`]
    );
    return;
  }

  const content = `${task.task_key} (${task.status}, ${task.priority}): ${task.title}. ${task.description || ''}`.trim();
  const contentHash = sha256(content);
  const docRes = await query<{ id: string }>(
    `INSERT INTO ai_documents (org_id, source_type, source_id, title, content, content_hash, allowed_roles, embedding_version, revoked_at)
     VALUES ($1, 'task', $2, $3, $4, $5, ARRAY['platform_admin','org_owner','project_manager','team_member','auditor']::text[], 'det-v1', NULL)
     ON CONFLICT (org_id, source_type, source_id)
     DO UPDATE SET title = EXCLUDED.title, content = EXCLUDED.content, content_hash = EXCLUDED.content_hash, revoked_at = NULL, indexed_at = NOW(), updated_at = NOW()
     RETURNING id`,
    [task.org_id, task.task_key, `${task.task_key}: ${task.title}`, content, contentHash]
  );
  const emb = deterministicEmbed(`${task.task_key} ${task.title} ${content}`);
  await query(
    `INSERT INTO ai_chunks (org_id, document_id, chunk_index, content, token_count, embedding_version, embedding_json, allowed_roles, source_ref, revoked_at)
     VALUES ($1, $2, 0, $3, $4, 'det-v1', $5::jsonb, ARRAY['platform_admin','org_owner','project_manager','team_member','auditor']::text[], $6, NULL)
     ON CONFLICT (document_id, chunk_index)
     DO UPDATE SET content = EXCLUDED.content, token_count = EXCLUDED.token_count, embedding_json = EXCLUDED.embedding_json, revoked_at = NULL`,
    [task.org_id, docRes.rows[0].id, content, content.split(/\s+/).length, JSON.stringify(emb), `task:${task.task_key}`]
  );
}
