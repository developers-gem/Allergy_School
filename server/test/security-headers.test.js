import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { resetEnvCache } from '../src/config/env.js';
import { makeApp } from './helpers.js';

afterEach(() => resetEnvCache());

describe('security headers', () => {
  it('sends a deny-all CSP, no caching and the other hardening headers on API responses', async () => {
    const res = await request(makeApp()).get('/api/v1/health');
    expect(res.headers['content-security-policy']).toBe(
      "default-src 'none';frame-ancestors 'none';base-uri 'none';form-action 'none'",
    );
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['cross-origin-resource-policy']).toBe('same-site');
    expect(res.headers['permissions-policy']).toMatch(/camera=\(\)/);
    expect(res.headers['x-powered-by']).toBeUndefined();
    // HSTS only in production (it would pin plain-http development hosts).
    expect(res.headers['strict-transport-security']).toBeUndefined();
  });

  it('errors carry the same headers', async () => {
    const res = await request(makeApp()).get('/api/v1/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['content-security-policy']).toMatch(/default-src 'none'/);
  });

  it('CORS admits only configured origins', async () => {
    const app = makeApp();
    const ok = await request(app).get('/api/v1/health').set('Origin', 'http://localhost:5173');
    expect(ok.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    const bad = await request(app).get('/api/v1/health').set('Origin', 'https://evil.example');
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
  });
});
