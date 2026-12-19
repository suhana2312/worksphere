import os from 'os';
import { pool } from './db/pool';
import { logger } from './lib/logger';
import { processNextJob } from './services/queue';

const workerId = `worker-${os.hostname()}-${process.pid}`;
let stopping = false;

async function loop() {
  logger.info('WorkSphere background worker started', { workerId });
  while (!stopping) {
    try {
      const processed = await processNextJob(workerId);
      if (!processed) {
        await new Promise((r) => setTimeout(r, 1500));
      }
    } catch (err) {
      logger.error('Worker loop error', { error: err instanceof Error ? err.message : String(err) });
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  await pool.end();
  logger.info('WorkSphere worker stopped gracefully', { workerId });
}

process.on('SIGTERM', () => {
  stopping = true;
  logger.info('Worker draining current job before exit (SIGTERM)', { workerId });
});
process.on('SIGINT', () => {
  stopping = true;
  logger.info('Worker draining current job before exit (SIGINT)', { workerId });
});

void loop();
