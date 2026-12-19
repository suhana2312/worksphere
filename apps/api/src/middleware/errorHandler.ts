import { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { AppError } from '../lib/errors';
import { logger } from '../lib/logger';
import { sendError } from '../lib/response';

export function notFoundHandler(_req: Request, res: Response) {
  return sendError(res, 404, 'NOT_FOUND', 'Endpoint not found');
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  const requestId = (res.locals.requestId as string) || 'unknown';

  if (err instanceof AppError) {
    if (err.statusCode >= 500) {
      logger.error('app_error', { requestId, code: err.code, message: err.message });
    }
    return sendError(res, err.statusCode, err.code, err.message, err.details);
  }

  if (err instanceof ZodError) {
    return sendError(
      res,
      400,
      'VALIDATION_ERROR',
      'Invalid request input',
      err.issues.map((i) => ({ path: i.path.join('.'), message: i.message }))
    );
  }

  // Safe handling of PostgreSQL integrity error codes
  const pgErr = err as { code?: string; detail?: string };
  if (pgErr?.code === '23505') {
    return sendError(res, 409, 'CONFLICT', 'A record with the same unique key already exists');
  }
  if (pgErr?.code === '23503') {
    return sendError(res, 400, 'INVALID_REFERENCE', 'Referenced record does not exist');
  }
  if (pgErr?.code === '22P02') {
    return sendError(res, 400, 'INVALID_ID', 'Malformed identifier format');
  }

  // Never expose stack traces or raw internals to clients
  logger.error('unhandled_error', {
    requestId,
    path: req.originalUrl,
    error: err instanceof Error ? err.message : 'Unknown error',
  });
  return sendError(res, 500, 'INTERNAL_ERROR', 'An unexpected server error occurred');
}
