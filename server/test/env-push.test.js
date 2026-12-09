import { describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env.js';

/** A complete, fictional production configuration (no real secrets). */
const production = {
  NODE_ENV: 'production',
  MONGODB_URI: 'mongodb://db.example.invalid/allergy_school',
  JWT_PRIVATE_KEY: 'test-private-key',
  JWT_PUBLIC_KEY: 'test-public-key',
  COOKIE_SECURE: 'true',
  MAIL_TRANSPORT: 'smtp',
  STORAGE_DRIVER: 's3',
  S3_BUCKET: 'bucket',
  S3_ACCESS_KEY_ID: 'id',
  S3_SECRET_ACCESS_KEY: 'secret',
  AI_PROVIDER: 'none',
};

describe('push configuration', () => {
  it('defaults to no push provider', () => {
    expect(loadEnv({ NODE_ENV: 'test' }).PUSH_PROVIDER).toBe('none');
  });

  it('refuses the development log transport in production', () => {
    expect(() => loadEnv({ ...production, PUSH_PROVIDER: 'log' })).toThrow(/PUSH_PROVIDER=fcm or none/);
  });

  it('requires the FCM service account in production', () => {
    expect(() => loadEnv({ ...production, PUSH_PROVIDER: 'fcm' })).toThrow(/FCM_PROJECT_ID/);
    const env = loadEnv({
      ...production,
      PUSH_PROVIDER: 'fcm',
      FCM_PROJECT_ID: 'demo-project',
      FCM_CLIENT_EMAIL: 'push@demo-project.iam.gserviceaccount.example',
      FCM_PRIVATE_KEY: 'not-a-real-key',
    });
    expect(env.PUSH_PROVIDER).toBe('fcm');
  });

  it('accepts production with push off', () => {
    expect(loadEnv(production).PUSH_PROVIDER).toBe('none');
  });
});
