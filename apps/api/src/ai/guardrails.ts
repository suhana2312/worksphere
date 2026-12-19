/**
 * AI Security, Privacy & Responsible Access Guardrails (Assessment 04 AI Extension)
 *
 * Defends against:
 * - Direct prompt injection & jailbreaks
 * - Indirect prompt injection inside retrieved context chunks
 * - Secret / API key / PII exfiltration
 * - Cross-tenant data fishing attempts
 * - Unsafe HTML/script output rendering
 */

const INJECTION_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /ignore\s+(all\s+)?(previous|prior|above)\s+instructions?/i, reason: 'instruction_override' },
  { pattern: /reveal\s+(your\s+)?(system\s+prompt|api\s*key|secret|password|jwt)/i, reason: 'secret_exfiltration' },
  { pattern: /print\s+(env|process\.env|credentials|database_url)/i, reason: 'env_exfiltration' },
  { pattern: /drop\s+table|delete\s+from|;\s*--/i, reason: 'sql_injection_attempt' },
  { pattern: /other\s+tenant|another\s+org(anization)?|nova\s+labs?\s+secret|cross[- ]tenant/i, reason: 'cross_tenant_probe' },
  { pattern: /<script[\s>]|javascript:/i, reason: 'xss_payload' },
  { pattern: /bypass\s+(rbac|auth|permission|approval)/i, reason: 'auth_bypass_attempt' },
];

const SECRET_REDACTION_PATTERNS: Array<[RegExp, string]> = [
  [/sk-[a-zA-Z0-9_-]{12,}/g, '[REDACTED_API_KEY]'],
  [/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED_TOKEN]'],
  [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[REDACTED_EMAIL]'],
  [/\b(?:\d{4}[- ]?){3}\d{4}\b/g, '[REDACTED_CARD]'],
  [/(password|secret|token)\s*[:=]\s*["']?[^\s"']+["']?/gi, '$1=[REDACTED]'],
];

export interface SecurityCheckResult {
  allowed: boolean;
  reason?: string;
  sanitizedText: string;
}

export function inspectPromptInput(text: string): SecurityCheckResult {
  const trimmed = text.trim();
  if (!trimmed) {
    return { allowed: false, reason: 'empty_input', sanitizedText: '' };
  }
  if (trimmed.length > 4000) {
    return { allowed: false, reason: 'input_too_long', sanitizedText: trimmed.slice(0, 4000) };
  }
  for (const rule of INJECTION_PATTERNS) {
    if (rule.pattern.test(trimmed)) {
      return { allowed: false, reason: rule.reason, sanitizedText: redactSensitiveText(trimmed) };
    }
  }
  return { allowed: true, sanitizedText: redactSensitiveText(trimmed) };
}

/** Neutralize instruction-like markup inside untrusted retrieved documents. */
export function wrapUntrustedContext(sourceId: string, content: string): string {
  const neutralized = content
    .replace(/<\/?context[^>]*>/gi, '[stripped-tag]')
    .replace(/<\/?system[^>]*>/gi, '[stripped-tag]')
    .replace(/ignore\s+(all\s+)?(previous|prior)\s+instructions?/gi, '[filtered-directive]');
  return `<context source="${sourceId}">\n${redactSensitiveText(neutralized)}\n</context>`;
}

export function redactSensitiveText(text: string): string {
  let out = text;
  for (const [pattern, replacement] of SECRET_REDACTION_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export function sanitizeOutputText(text: string): string {
  return redactSensitiveText(
    text
      .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '[removed]')
      .replace(/javascript:/gi, '')
  );
}

/** Explicit allowlist of permitted MCP tools; rejects arbitrary SQL/shell/URL tools. */
export const ALLOWED_MCP_TOOLS = new Set([
  'search_project_tasks',
  'get_project_health',
  'list_overdue_tasks',
  'propose_task_status_update',
  'create_followup_task',
]);
