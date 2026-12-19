import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { Citation } from '@worksphere/shared';
import { config } from '../config/env';
import { query } from '../db/pool';
import { metrics } from '../lib/metrics';
import { logger } from '../lib/logger';
import { redactSensitiveText, sanitizeOutputText, wrapUntrustedContext } from './guardrails';

export interface PromptTemplate {
  id: string;
  version: string;
  owner: string;
  maxOutputTokens: number;
  temperature: number;
  system: string;
  outputSchema: string;
}

export const GroundedAnswerSchema = z.object({
  answer: z.string().min(1),
  confidence: z.number().min(0).max(1),
  isSuggestion: z.boolean(),
  evidenceInsufficient: z.boolean(),
  citations: z.array(
    z.object({
      sourceType: z.string(),
      sourceId: z.string(),
      title: z.string(),
      excerpt: z.string(),
      score: z.number().min(0).max(1),
      verifiedRecord: z.boolean(),
    })
  ),
});

export type GroundedAnswer = z.infer<typeof GroundedAnswerSchema>;

export function loadPromptTemplate(promptName: string, version = config.AI_PROMPT_VERSION): PromptTemplate {
  const candidates = [
    path.resolve(process.cwd(), 'prompts', version, `${promptName}.json`),
    path.resolve(process.cwd(), '../../prompts', version, `${promptName}.json`),
    path.resolve(process.cwd(), '../../prompts', 'v1.0.0', `${promptName}.json`),
  ];
  for (const file of candidates) {
    if (fs.existsSync(file)) {
      return JSON.parse(fs.readFileSync(file, 'utf8')) as PromptTemplate;
    }
  }
  return {
    id: promptName,
    version,
    owner: '@worksphere/ai-platform',
    maxOutputTokens: config.AI_MAX_TOKENS,
    temperature: 0.1,
    system: 'Answer strictly using verified tenant context. Cite sources and refuse unsafe requests.',
    outputSchema: 'GroundedAnswerV1',
  };
}

export interface LlmCallOptions {
  orgId: string;
  userId: string;
  correlationId: string;
  operation: string;
  userQuery: string;
  citations: Citation[];
  promptName?: string;
}

export interface LlmResult {
  answer: GroundedAnswer;
  provider: string;
  model: string;
  promptVersion: string;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
  degraded: boolean;
}

async function callOpenAiCompatible(
  systemPrompt: string,
  userMessage: string,
  maxTokens: number
): Promise<{ text: string; promptTokens: number; completionTokens: number }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.AI_TIMEOUT_MS);
  try {
    const res = await fetch(`${config.OPENAI_BASE_URL.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.OPENAI_API_KEY}`,
      },
      body: JSON.stringify({
        model: config.OPENAI_MODEL,
        max_tokens: Math.min(maxTokens, config.AI_MAX_TOKENS),
        temperature: 0.1,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userMessage },
        ],
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Provider HTTP ${res.status}`);
    }
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    return {
      text: json.choices?.[0]?.message?.content ?? 'No response generated.',
      promptTokens: json.usage?.prompt_tokens ?? Math.ceil(userMessage.length / 4),
      completionTokens: json.usage?.completion_tokens ?? 60,
    };
  } finally {
    clearTimeout(timeout);
  }
}

function buildDeterministicMockAnswer(userQuery: string, citations: Citation[]): GroundedAnswer {
  if (citations.length === 0) {
    return {
      answer:
        'I do not have enough verified project records in your organization to answer that reliably. Please clarify the project key or task ID, or create a task directly in the board.',
      confidence: 0.15,
      isSuggestion: true,
      evidenceInsufficient: true,
      citations: [],
    };
  }
  const top = citations.slice(0, 3);
  const summaryLines = top.map((c) => `• [${c.sourceId}] ${c.title}: ${c.excerpt}`);
  return {
    answer: sanitizeOutputText(
      `Based on ${top.length} verified record(s) in your workspace for "${redactSensitiveText(userQuery)}":\n\n${summaryLines.join('\n')}\n\n[AI Suggestion — verify before acting] Review the cited records above or request a formal workflow approval if status updates are needed.`
    ),
    confidence: Math.min(0.95, Number((top.reduce((s, c) => s + c.score, 0) / top.length).toFixed(2))),
    isSuggestion: true,
    evidenceInsufficient: false,
    citations: top,
  };
}

/** Provider-agnostic LLM orchestration with retries, timeouts, fallback, and metadata-only logging. */
export async function generateGroundedAnswer(opts: LlmCallOptions): Promise<LlmResult> {
  const start = Date.now();
  const template = loadPromptTemplate(opts.promptName ?? 'assistant_grounded_qa');
  const wrappedContext = opts.citations
    .map((c) => wrapUntrustedContext(c.sourceId, `${c.title}\n${c.excerpt}`))
    .join('\n\n');
  const userMessage = `${wrappedContext}\n\n<user_query>\n${redactSensitiveText(opts.userQuery)}\n</user_query>`;

  let provider: string = config.AI_PROVIDER;
  let model = provider === 'mock' ? 'worksphere-mock-v1' : config.OPENAI_MODEL;
  let promptTokens = Math.ceil((template.system.length + userMessage.length) / 4);
  let completionTokens = 0;
  let degraded = false;
  let answer: GroundedAnswer;
  let logStatus: 'success' | 'fallback' | 'error' = 'success';
  let errorCode: string | null = null;

  if (provider === 'openai_compatible' && config.OPENAI_API_KEY) {
    let lastError: unknown;
    for (let attempt = 0; attempt <= config.AI_MAX_RETRIES; attempt++) {
      try {
        const res = await callOpenAiCompatible(template.system, userMessage, template.maxOutputTokens);
        promptTokens = res.promptTokens;
        completionTokens = res.completionTokens;
        answer = GroundedAnswerSchema.parse({
          answer: sanitizeOutputText(res.text),
          confidence: opts.citations.length > 0 ? 0.82 : 0.25,
          isSuggestion: true,
          evidenceInsufficient: opts.citations.length === 0,
          citations: opts.citations.slice(0, 5),
        });
        lastError = null;
        break;
      } catch (err) {
        lastError = err;
        if (attempt < config.AI_MAX_RETRIES) {
          await new Promise((r) => setTimeout(r, 150 * Math.pow(2, attempt)));
        }
      }
    }
    if (lastError) {
      logger.warn('AI provider failed; degrading gracefully to deterministic fallback', {
        correlationId: opts.correlationId,
        error: lastError instanceof Error ? lastError.message : 'provider_error',
      });
      degraded = true;
      logStatus = 'fallback';
      errorCode = 'PROVIDER_UNAVAILABLE';
      provider = 'mock_fallback';
      model = 'worksphere-fallback-v1';
      answer = buildDeterministicMockAnswer(opts.userQuery, opts.citations);
      completionTokens = Math.ceil(answer.answer.length / 4);
    }
  } else {
    provider = 'mock';
    model = 'worksphere-mock-v1';
    answer = buildDeterministicMockAnswer(opts.userQuery, opts.citations);
    completionTokens = Math.ceil(answer.answer.length / 4);
  }

  const latencyMs = Date.now() - start;
  const estimatedCostUsd =
    provider === 'mock' || provider === 'mock_fallback'
      ? 0
      : Number(((promptTokens * 0.00000015) + (completionTokens * 0.0000006)).toFixed(6));

  metrics.recordAi(opts.operation, logStatus, promptTokens + completionTokens, estimatedCostUsd, latencyMs);

  // Persist metadata ONLY — never secrets or raw sensitive user content
  await query(
    `INSERT INTO ai_request_logs
       (org_id, user_id, correlation_id, provider, model, prompt_version, operation, prompt_tokens, completion_tokens, estimated_cost_usd, latency_ms, status, error_code)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [
      opts.orgId,
      opts.userId,
      opts.correlationId,
      provider,
      model,
      template.version,
      opts.operation,
      promptTokens,
      completionTokens,
      estimatedCostUsd,
      latencyMs,
      logStatus,
      errorCode,
    ]
  ).catch(() => undefined);

  return {
    answer: answer!,
    provider,
    model,
    promptVersion: template.version,
    promptTokens,
    completionTokens,
    latencyMs,
    degraded,
  };
}
