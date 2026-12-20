import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import { config } from './config/env';
import { checkDatabaseHealth } from './db/pool';
import { metrics } from './lib/metrics';
import { requestContext } from './middleware/requestContext';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { openApiSpec } from './openapi/spec';
import authRoutes from './routes/auth.routes';
import orgsRoutes, { publicInvitationsRouter } from './routes/orgs.routes';
import projectsRoutes from './routes/projects.routes';
import automationRoutes, { publicWebhookRouter } from './routes/automation.routes';
import aiRoutes from './routes/ai.routes';

export function createApp() {
  const app = express();

  app.use(helmet());
  app.use(
    cors({
      origin: config.CORS_ORIGINS.split(',').map((s) => s.trim()),
      credentials: true,
    })
  );
  app.use(express.json({ limit: '2mb' }));
  app.use(requestContext);

  // Friendly root index so clicking the base API URL shows live status & docs links
  app.get('/', (_req, res) => {
    res.json({
      service: 'WorkSphere Core API',
      version: '1.1.0',
      status: 'ok',
      webApp: 'https://worksphere-drab.vercel.app',
      docs: '/api/docs',
      openapi: '/api/openapi.json',
      health: '/health',
      ready: '/ready',
      metrics: '/metrics',
      apiBase: '/api/v1',
    });
  });

  // Health, readiness & Prometheus metrics
  app.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'worksphere-api',
      version: '1.1.0',
      aiEnabled: config.AI_ENABLED,
      aiProvider: config.AI_PROVIDER,
      promptVersion: config.AI_PROMPT_VERSION,
      queueDriver: config.QUEUE_DRIVER,
    });
  });

  app.get('/ready', async (_req, res) => {
    const dbOk = await checkDatabaseHealth();
    res.status(dbOk ? 200 : 503).json({
      status: dbOk ? 'ready' : 'degraded',
      checks: { database: dbOk ? 'up' : 'down' },
    });
  });

  app.get('/metrics', (_req, res) => {
    res.setHeader('Content-Type', 'text/plain; version=0.0.4');
    res.send(metrics.toPrometheusText());
  });

  // OpenAPI / Swagger UI (Assessment 13)
  app.get('/api/openapi.json', (_req, res) => res.json(openApiSpec));
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec));

  // Versioned REST API v1
  app.use('/api/v1/webhooks', publicWebhookRouter);
  app.use('/api/v1/orgs/invitations', publicInvitationsRouter);
  app.use('/api/v1/auth', authRoutes);
  app.use('/api/v1/orgs', orgsRoutes);
  app.use('/api/v1', projectsRoutes);
  app.use('/api/v1', automationRoutes);
  app.use('/api/v1', aiRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
