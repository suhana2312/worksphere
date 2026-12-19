import { Response } from 'express';
import { ApiMeta } from '@worksphere/shared';

export function sendSuccess<T>(res: Response, data: T, statusCode = 200, extraMeta?: Partial<ApiMeta>) {
  const requestId = (res.locals.requestId as string) || 'unknown';
  return res.status(statusCode).json({
    success: true,
    data,
    meta: { requestId, ...extraMeta },
  });
}

export function sendPaginated<T>(
  res: Response,
  items: T[],
  page: number,
  limit: number,
  total: number
) {
  const requestId = (res.locals.requestId as string) || 'unknown';
  const totalPages = Math.max(1, Math.ceil(total / limit));
  return res.status(200).json({
    success: true,
    data: items,
    meta: { requestId, page, limit, total, totalPages },
  });
}

export function sendError(
  res: Response,
  statusCode: number,
  code: string,
  message: string,
  details?: unknown
) {
  const requestId = (res.locals.requestId as string) || 'unknown';
  return res.status(statusCode).json({
    success: false,
    error: { code, message, ...(details !== undefined ? { details } : {}) },
    meta: { requestId },
  });
}
