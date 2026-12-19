import http from 'http';
import { createApp } from './app';
import { config } from './config/env';
import { pool } from './db/pool';
import { logger } from './lib/logger';
import { attachSocketServer } from './realtime/socket';

const app = createApp();
const server = http.createServer(app);
attachSocketServer(server);

const port = Number(process.env.PORT) || config.API_PORT;
server.listen(port, '0.0.0.0', () => {
  logger.info('WorkSphere API listening', {
    port,
    env: config.NODE_ENV,
    aiEnabled: config.AI_ENABLED,
    aiProvider: config.AI_PROVIDER,
    queueDriver: config.QUEUE_DRIVER,
    docs: `http://localhost:${config.API_PORT}/api/docs`,
  });
});

function gracefulShutdown(signal: string) {
  logger.info('Received shutdown signal, draining connections...', { signal });
  server.close(() => {
    void pool.end().then(() => {
      logger.info('Graceful shutdown complete');
      process.exit(0);
    });
  });
  setTimeout(() => {
    logger.warn('Forced shutdown after timeout');
    process.exit(1);
  }, 10_000).unref();
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
