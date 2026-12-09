// @ts-check
import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0', ''])
  .optional()
  .transform((v) => v === 'true' || v === '1');
const int = (def) => z.coerce.number().int().positive().default(def);

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: int(4000),
  TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  API_PUBLIC_URL: z.string().url().default('http://localhost:4000'),
  WEB_APP_URL: z.string().url().default('http://localhost:5173'),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
  MONGODB_URI: z
    .string()
    .min(1)
    .default('mongodb://localhost:27017/allergy_school?replicaSet=rs0&directConnection=true'),
  JWT_PRIVATE_KEY: z.string().optional().default(''),
  JWT_PUBLIC_KEY: z.string().optional().default(''),
  JWT_KEY_ID: z.string().min(1).default('dev-1'),
  JWT_ISSUER: z.string().min(1).default('allergy-school'),
  JWT_AUDIENCE: z.string().min(1).default('allergy-school-api'),
  ACCESS_TOKEN_TTL_SECONDS: int(900),
  REFRESH_TOKEN_IDLE_DAYS: int(30),
  REFRESH_TOKEN_ABSOLUTE_DAYS: int(90),
  COOKIE_SECURE: bool,
  ALLOW_OPEN_REGISTRATION: bool,
  LOGIN_MAX_FAILURES: int(5),
  LOGIN_LOCK_MINUTES: int(15),
  /** Platform routes need two-step sign-in. Defaults to on in production, off elsewhere. */
  PLATFORM_MFA_REQUIRED: z.enum(['true', 'false']).optional(),
  INVITATION_TTL_DAYS: int(7),
  RATE_LIMIT_AUTH_PER_MIN: int(10),
  RATE_LIMIT_GENERAL_PER_MIN: int(300),
  /** Upload starts per person per minute. */
  RATE_LIMIT_UPLOAD_PER_MIN: int(30),
  MAIL_FROM: z.string().default('Allergy School <no-reply@allergyschool.local>'),
  SMTP_HOST: z.string().default('localhost'),
  SMTP_PORT: int(1025),
  SMTP_USER: z.string().optional().default(''),
  SMTP_PASSWORD: z.string().optional().default(''),
  SMTP_SECURE: bool,
  ENABLE_API_DOCS: z.enum(['true', 'false', '']).optional(),
  SEED_PASSWORD: z.string().optional().default(''),
  /** smtp (default) or file: write each email as JSON into MAIL_FILE_DIR (development and e2e only). */
  MAIL_TRANSPORT: z.enum(['smtp', 'file']).default('smtp'),
  MAIL_FILE_DIR: z.string().default('var/mail'),
  /** local: files on disk, served through HMAC-signed API URLs (development/test only). s3: S3 or MinIO. */
  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  STORAGE_LOCAL_DIR: z.string().default('var/storage'),
  /** Signs local storage URLs. Generated per process when empty (URLs then die with the process). */
  STORAGE_SIGNING_SECRET: z.string().optional().default(''),
  S3_ENDPOINT: z.string().optional().default(''),
  S3_REGION: z.string().default('us-east-1'),
  S3_BUCKET: z.string().optional().default(''),
  S3_ACCESS_KEY_ID: z.string().optional().default(''),
  S3_SECRET_ACCESS_KEY: z.string().optional().default(''),
  S3_FORCE_PATH_STYLE: bool,
  /**
   * Malware scanning of finished uploads. none: no scan (files are marked "skipped"). clamav: a clamd
   * daemon over TCP (INSTREAM). Production refuses none unless FILE_SCAN_OPTIONAL=true is set on purpose.
   */
  /** Retention: cafeteria label photos are deleted this many days after upload. */
  LABEL_PHOTO_RETENTION_DAYS: int(30),
  FILE_SCAN_PROVIDER: z.enum(['none', 'clamav']).default('none'),
  FILE_SCAN_OPTIONAL: bool,
  CLAMAV_HOST: z.string().default('127.0.0.1'),
  CLAMAV_PORT: int(3310),
  CLAMAV_TIMEOUT_MS: int(30000),
  /**
   * Field-level encryption (AES-256-GCM) for secrets stored in the database, such as push tokens.
   * 32 random bytes, base64. The previous key is still accepted for reading during a rotation.
   */
  FIELD_ENCRYPTION_KEY: z.string().optional().default(''),
  FIELD_ENCRYPTION_KEY_PREVIOUS: z.string().optional().default(''),
  UPLOAD_URL_TTL_SECONDS: int(600),
  DOWNLOAD_URL_TTL_SECONDS: int(60),
  /** Hourly plan expiry and review reminders inside the API process. */
  PLAN_JOBS_ENABLED: z.enum(['true', 'false', '']).optional(),
  /**
   * AI provider for draft-only assistance. mock: deterministic fixtures (development, test, CI).
   * openai: an OpenAI-compatible Responses API. none: AI is off platform-wide. Production refuses mock.
   */
  AI_PROVIDER: z.enum(['mock', 'openai', 'none']).optional(),
  AI_OPENAI_BASE_URL: z.string().url().default('https://api.openai.com/v1'),
  AI_OPENAI_API_KEY: z.string().optional().default(''),
  AI_OPENAI_MODEL: z.string().optional().default(''),
  AI_TIMEOUT_MS: int(30000),
  /** AI calls per person per minute and per school per minute (per API instance). Over the limit, the manual path is used. */
  AI_RATE_LIMIT_USER_PER_MIN: int(20),
  AI_RATE_LIMIT_SCHOOL_PER_MIN: int(120),
  /** Largest model response accepted, in bytes. Anything bigger is rejected unread. */
  AI_MAX_OUTPUT_BYTES: int(65536),
  /**
   * Mobile push. none: off (default). log: record that a push would be sent (development, e2e).
   * fcm: Firebase Cloud Messaging HTTP v1 (APNs through FCM). Payloads are data-only and generic.
   */
  PUSH_PROVIDER: z.enum(['none', 'log', 'fcm']).default('none'),
  FCM_PROJECT_ID: z.string().optional().default(''),
  FCM_CLIENT_EMAIL: z.string().optional().default(''),
  /** The service account's private key (PEM). Provide it through the secrets manager, never in code. */
  FCM_PRIVATE_KEY: z.string().optional().default(''),
});

/** @typedef {z.infer<typeof schema> & { isProduction: boolean, isTest: boolean, corsOrigins: string[], apiDocsEnabled: boolean, planJobsEnabled: boolean, aiProvider: 'mock'|'openai'|'none', platformMfaRequired: boolean }} Env */

/**
 * Parse and validate process.env. Fails fast at boot with the names (never values) of invalid variables.
 * @param {Record<string, string | undefined>} source
 * @returns {Env}
 */
export function loadEnv(source = process.env) {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const names = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new Error(`Invalid environment configuration: ${names}`);
  }
  const env = parsed.data;
  const isProduction = env.NODE_ENV === 'production';
  if (isProduction) {
    const missing = [];
    if (!env.JWT_PRIVATE_KEY || !env.JWT_PUBLIC_KEY) missing.push('JWT_PRIVATE_KEY/JWT_PUBLIC_KEY');
    if (!env.COOKIE_SECURE) missing.push('COOKIE_SECURE=true');
    if (env.MAIL_TRANSPORT !== 'smtp') missing.push('MAIL_TRANSPORT=smtp');
    if (env.STORAGE_DRIVER !== 's3') missing.push('STORAGE_DRIVER=s3');
    if (env.STORAGE_DRIVER === 's3' && (!env.S3_BUCKET || !env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY))
      missing.push('S3_BUCKET/S3_ACCESS_KEY_ID/S3_SECRET_ACCESS_KEY');
    if (env.AI_PROVIDER === 'mock') missing.push('AI_PROVIDER=openai or none (mock is not allowed)');
    if (env.AI_PROVIDER === 'openai' && (!env.AI_OPENAI_API_KEY || !env.AI_OPENAI_MODEL))
      missing.push('AI_OPENAI_API_KEY/AI_OPENAI_MODEL');
    if (env.FILE_SCAN_PROVIDER === 'none' && !env.FILE_SCAN_OPTIONAL)
      missing.push('FILE_SCAN_PROVIDER=clamav (or FILE_SCAN_OPTIONAL=true to run without a scanner)');
    if (Buffer.from(env.FIELD_ENCRYPTION_KEY, 'base64').length !== 32)
      missing.push('FIELD_ENCRYPTION_KEY (32 random bytes, base64)');
    if (env.PUSH_PROVIDER === 'log') missing.push('PUSH_PROVIDER=fcm or none (log is not allowed)');
    if (env.PUSH_PROVIDER === 'fcm' && (!env.FCM_PROJECT_ID || !env.FCM_CLIENT_EMAIL || !env.FCM_PRIVATE_KEY))
      missing.push('FCM_PROJECT_ID/FCM_CLIENT_EMAIL/FCM_PRIVATE_KEY');
    if (missing.length) throw new Error(`Production configuration incomplete: ${missing.join(', ')}`);
  }
  return {
    ...env,
    isProduction,
    isTest: env.NODE_ENV === 'test',
    corsOrigins: env.CORS_ORIGINS.split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    apiDocsEnabled: env.ENABLE_API_DOCS ? env.ENABLE_API_DOCS === 'true' : !isProduction,
    planJobsEnabled: env.PLAN_JOBS_ENABLED ? env.PLAN_JOBS_ENABLED === 'true' : env.NODE_ENV !== 'test',
    aiProvider: env.AI_PROVIDER ?? (isProduction ? 'none' : 'mock'),
    platformMfaRequired: env.PLATFORM_MFA_REQUIRED ? env.PLATFORM_MFA_REQUIRED === 'true' : isProduction,
  };
}

/** @type {Env | undefined} */
let cached;
/** @returns {Env} */
export function env() {
  if (!cached) cached = loadEnv();
  return cached;
}
/** Test helper: re-read process.env. */
export function resetEnvCache() {
  cached = undefined;
}
