import { spawn, execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

const run = promisify(execFile);
const SERVER_DIR = resolve(import.meta.dirname, '../../server');
const API_PORT = 4100;
const WEB_ORIGIN = 'http://localhost:4173';
// Development-only password for fictional seed accounts in a throwaway database.
const SEED_PASSWORD = 'e2e-only-password-not-secret';

async function waitForHealth(url, child) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`API exited early with code ${child.exitCode}`);
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('API did not become healthy in time');
}

export default async function globalSetup() {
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
    WEB_APP_URL: WEB_ORIGIN,
    CORS_ORIGINS: WEB_ORIGIN,
    API_PUBLIC_URL: `http://localhost:${API_PORT}`,
    RATE_LIMIT_AUTH_PER_MIN: '1000',
    RATE_LIMIT_GENERAL_PER_MIN: '10000',
  };
  await run('node', ['scripts/seed-dev.js'], { cwd: SERVER_DIR, env });
  const api = spawn('node', ['src/server.js'], {
    cwd: SERVER_DIR,
    env,
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await waitForHealth(`http://localhost:${API_PORT}/api/v1/health`, api);

  process.env.E2E_MAIL_DIR = mailDir;
  process.env.E2E_PASSWORD = SEED_PASSWORD;

  return async () => {
    api.kill('SIGTERM');
    await replSet.stop();
    await rm(mailDir, { recursive: true, force: true });
    await rm(storageDir, { recursive: true, force: true });
  };
}
