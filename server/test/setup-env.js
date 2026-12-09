import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach } from 'vitest';

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = process.env.TEST_MONGODB_URI ?? 'mongodb://127.0.0.1:27017/allergy_school_test';
process.env.WEB_APP_URL ??= 'http://localhost:5173';
process.env.CORS_ORIGINS ??= 'http://localhost:5173';
process.env.STORAGE_DRIVER = 'local';
process.env.STORAGE_LOCAL_DIR ??= (await import('node:fs')).mkdtempSync(
  `${(await import('node:os')).tmpdir()}/allergy-school-test-storage-`,
);

const { resetEnvCache } = await import('../src/config/env.js');
resetEnvCache();
const { outbox } = await import('../src/services/mailer.js');
const { resetAiRateLimits } = await import('../src/modules/ai/ai.service.js');

beforeAll(async () => {
  if (mongoose.connection.readyState !== 1) await mongoose.connect(process.env.MONGODB_URI);
  await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
});
beforeEach(async () => {
  const collections = await mongoose.connection.db.collections();
  await Promise.all(collections.map((c) => c.deleteMany({})));
  outbox.length = 0;
  resetAiRateLimits();
});
afterAll(async () => {
  await mongoose.disconnect();
});
