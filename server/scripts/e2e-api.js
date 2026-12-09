/**
 * Starts a throwaway, seeded API for end-to-end tests of clients that are not driven by Playwright
 * (the Flutter app's integration tests). Development only: in-memory MongoDB, fictional seed data,
 * mock AI, file mail, local storage, push written to the log. Stop it with Ctrl+C.
 *
 *   node scripts/e2e-api.js            # API on http://localhost:4100
 */
import { spawn, execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

const run = promisify(execFile);
const SERVER_DIR = resolve(import.meta.dirname, '..');
const API_PORT = Number(process.env.E2E_API_PORT || 4100);
// Development-only password for fictional seed accounts in a throwaway database.
// nosemgrep: node_password -- fictional e2e-only value for an in-memory database
const SEED_PASSWORD = 'e2e-only-password-not-secret';

const replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
const mailDir = await mkdtemp(join(tmpdir(), 'allergy-school-e2e-mail-'));
const storageDir = await mkdtemp(join(tmpdir(), 'allergy-school-e2e-storage-'));
const env = {
  ...process.env,
  NODE_ENV: 'development',
  LOG_LEVEL: 'warn',
  PORT: String(API_PORT),
  MONGODB_URI: replSet.getUri('allergy_school_e2e'),
  SEED_PASSWORD,
  AI_PROVIDER: 'mock',
  PUSH_PROVIDER: 'log',
  MAIL_TRANSPORT: 'file',
  MAIL_FILE_DIR: mailDir,
  STORAGE_DRIVER: 'local',
  STORAGE_LOCAL_DIR: storageDir,
  WEB_APP_URL: 'http://localhost:4173',
  CORS_ORIGINS: 'http://localhost:4173',
  API_PUBLIC_URL: `http://localhost:${API_PORT}`,
  RATE_LIMIT_AUTH_PER_MIN: '1000',
  RATE_LIMIT_GENERAL_PER_MIN: process.env.RATE_LIMIT_GENERAL_PER_MIN ?? '10000',
};
await run('node', ['scripts/seed-dev.js'], { cwd: SERVER_DIR, env });
const api = spawn('node', ['src/server.js'], {
  cwd: SERVER_DIR,
  env,
  stdio: ['ignore', 'inherit', 'inherit'],
});

async function stop() {
  api.kill('SIGTERM');
  await replSet.stop();
  await rm(mailDir, { recursive: true, force: true });
  await rm(storageDir, { recursive: true, force: true });
  process.exit(0);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
api.on('exit', (code) => {
  if (code) console.error(`API exited with code ${code}`);
});
console.log(`Seeded e2e API on http://localhost:${API_PORT}/api/v1 (password: ${SEED_PASSWORD})`);
