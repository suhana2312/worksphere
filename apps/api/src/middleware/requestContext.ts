import { NextFunction, Request, Response } from 'express';
import crypto from 'crypto';
import { logger } from '../lib/logger';
import { metrics } from '../lib/metrics';

export function requestContext(req: Request, res: Response, next: NextFunction) {
  const incomingId = req.header('x-request-id') || req.header('x-correlation-id');
  const requestId = incomingId && incomingId.length <= 100 ? incomingId : crypto.randomUUID();
  res.locals.requestId = requestId;
  res.setHeader('x-request-id', requestId);
  const start = Date.now();

  res.on('finish', () => {
    const durationMs = Date.now() - start;
    const route = req.route?.path ? `${req.baseUrl}${req.route.path}` : req.path;
    metrics.incHttp(req.method, route, res.statusCode, durationMs);
    if (req.path !== '/health' && req.path !== '/metrics') {
      logger.info('http_request', {
        requestId,
        method: req.method,
        path: req.originalUrl,
        status: res.statusCode,
        durationMs,
        orgId: req.user?.orgId,
        userId: req.user?.id,
      });
    }
  });

  next();
}
