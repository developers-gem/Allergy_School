import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests against a real API and a seeded in-memory MongoDB (see e2e/global-setup.js).
 * The web app is built and served by `vite preview`, which proxies /api to the e2e API.
 */
export const E2E_API_PORT = 4100;
const WEB_PORT = 4173;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  timeout: 60_000,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  globalSetup: './e2e/global-setup.js',
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: 'off',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], deviceScaleFactor: 1 } }],
  webServer: {
    command: 'npx vite build && npx vite preview',
    url: `http://localhost:${WEB_PORT}`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: { API_PROXY_TARGET: `http://localhost:${E2E_API_PORT}` },
  },
});
