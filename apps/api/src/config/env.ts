import dotenv from 'dotenv';
import path from 'path';
import { z } from 'zod';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  APP_URL: z.string().default('http://localhost:3000'),
  AI_SERVICE_URL: z.string().default('http://127.0.0.1:8000'),
  DATABASE_URL: z.string().default('postgresql://postgres:postgres@127.0.0.1:5432/worksphere'),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  DATABASE_SSL: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  QUEUE_DRIVER: z.enum(['postgres', 'redis', 'memory']).default('postgres'),
  REDIS_URL: z.string().default('redis://127.0.0.1:6379'),
  JWT_ACCESS_SECRET: z.string().min(16).default('dev-access-secret-change-in-production-32chars'),
  JWT_REFRESH_SECRET: z.string().min(16).default('dev-refresh-secret-change-in-production-32chars'),
  JWT_ACCESS_TTL: z.string().default('15m'),
  JWT_REFRESH_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  SERVICE_AUTH_SECRET: z.string().min(16).default('dev-service-hmac-secret-change-in-prod-32c'),
  WEBHOOK_SIGNING_SECRET: z.string().min(16).default('dev-webhook-hmac-secret-change-in-prod-32c'),
  CORS_ORIGINS: z.string().default('http://localhost:3000'),
  AI_ENABLED: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
  AI_PROVIDER: z.enum(['mock', 'openai_compatible']).default('mock'),
  OPENAI_BASE_URL: z.string().default('https://api.openai.com/v1'),
  OPENAI_API_KEY: z.string().default(''),
  OPENAI_MODEL: z.string().default('gpt-4o-mini'),
  AI_TIMEOUT_MS: z.coerce.number().int().min(500).max(60000).default(10000),
  AI_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(2),
  AI_MAX_TOKENS: z.coerce.number().int().min(64).max(4096).default(1024),
  AI_RATE_LIMIT_PER_MIN: z.coerce.number().int().min(1).max(1000).default(30),
  AI_PROMPT_VERSION: z.string().default('v1.0.0'),
  AI_MAX_AGENT_STEPS: z.coerce.number().int().min(1).max(20).default(6),
  AI_COST_BUDGET_USD_DAILY: z.coerce.number().min(0).default(5),
  EMAIL_DRIVER: z.enum(['outbox', 'smtp']).default('outbox'),
  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  LOCAL_STORAGE_DIR: z.string().default('./data/uploads'),
  BILLING_DRIVER: z.enum(['sandbox', 'stripe']).default('sandbox'),
  CALENDAR_WEBHOOK_URL: z.string().default(''),
});

export type AppConfig = z.infer<typeof EnvSchema>;
export const config: AppConfig = EnvSchema.parse(process.env);
