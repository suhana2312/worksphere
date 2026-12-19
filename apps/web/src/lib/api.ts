import { ApiFailure, ApiSuccess } from '@worksphere/shared';

const configuredApiUrl = process.env.NEXT_PUBLIC_API_URL;
export const API_BASE =
  configuredApiUrl && !configuredApiUrl.includes('localhost') && !configuredApiUrl.includes('127.0.0.1')
    ? configuredApiUrl
    : typeof window !== 'undefined' && window.location.port !== '3000'
      ? '/api/v1'
      : configuredApiUrl || 'http://localhost:4000/api/v1';

export class ApiClientError extends Error {
  status: number;
  code: string;
  details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { token?: string | null } = {}
): Promise<T> {
  const { token, headers, ...rest } = options;
  const res = await fetch(`${API_BASE}${path}`, {
    ...rest,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(headers ?? {}),
    },
  });

  const json = (await res.json().catch(() => null)) as ApiSuccess<T> | ApiFailure | null;
  if (!res.ok || !json || !json.success) {
    const errBody = (json as ApiFailure | null)?.error;
    throw new ApiClientError(
      res.status,
      errBody?.code ?? 'NETWORK_ERROR',
      errBody?.message ?? `Request failed (${res.status})`,
      errBody?.details
    );
  }
  return json.data;
}
