import { expect, test } from '@playwright/test';
import { signIn } from './helpers.js';

// PWA and offline safety (docs/phase-1/04-security-privacy.md §10.8). Seed data is fictional.
const TEACHER = 'teacher@example.test';
const nav = (page) => page.getByRole('navigation', { name: 'Main' });

/** Collect Content-Security-Policy violations reported by the page. */
async function watchCsp(page) {
  const violations = [];
  page.on('console', (m) => {
    if (/Content Security Policy/i.test(m.text())) violations.push(m.text());
  });
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) =>
      console.error(`Content Security Policy violation: ${e.violatedDirective} ${e.blockedURI}`),
    );
  });
  return violations;
}

async function serviceWorkerReady(page) {
  await page.waitForFunction(async () => Boolean(await navigator.serviceWorker?.ready), null, {
    timeout: 20_000,
  });
}

test.describe.serial('installable app and offline safety', () => {
  test('serves a valid manifest and registers a service worker that caches the app shell only', async ({
    page,
    request,
  }) => {
    const manifest = await (await request.get('/manifest.webmanifest')).json();
    expect(manifest).toMatchObject({ name: 'Allergy School', display: 'standalone', start_url: '/' });
    expect(manifest.icons.map((i) => i.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']));
    expect(manifest.icons.some((i) => i.purpose === 'maskable')).toBe(true);
    for (const icon of manifest.icons) expect((await request.get(icon.src)).ok()).toBe(true);

    const csp = await watchCsp(page);
    await page.goto('/login');
    await expect(page.locator('link[rel="manifest"]')).toHaveCount(1);
    await serviceWorkerReady(page);
    // The page's security headers come from the same module as production (web/security-headers.js).
    const res = await request.get('/login');
    expect(res.headers()['content-security-policy']).toContain("script-src 'self'");
    expect(res.headers()['content-security-policy']).toContain("frame-ancestors 'none'");

    await signIn(page, TEACHER);
    await nav(page).getByRole('link', { name: 'Students' }).click();
    await expect(page.getByRole('button', { name: /Open Ada/ })).toBeVisible();

    // Only the precache exists, and it holds no API response.
    const cached = await page.evaluate(async () => {
      const out = [];
      for (const name of await caches.keys())
        for (const req of await (await caches.open(name)).keys())
          out.push(`${name} ${new URL(req.url).pathname}`);
      return out;
    });
    expect(cached.length).toBeGreaterThan(5);
    expect(cached.every((c) => c.startsWith('workbox-precache'))).toBe(true);
    expect(cached.some((c) => c.includes('/api/'))).toBe(false);
    expect(csp).toEqual([]);
  });

  test('the app shell opens offline from the service worker', async ({ page, context }) => {
    await page.goto('/login');
    await serviceWorkerReady(page);
    await page.reload(); // now controlled by the service worker
    await context.setOffline(true);
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: /Sign in/ })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'You are offline' })).toBeVisible();
    await context.setOffline(false);
  });

  test('emergency steps tapped offline wait on screen, then are sent with their tap time', async ({
    page,
    context,
  }) => {
    const csp = await watchCsp(page);
    await signIn(page, TEACHER);
    await nav(page).getByRole('link', { name: 'Students' }).click();
    await page.getByRole('button', { name: /Open Ada/ }).click();
    await page.getByRole('button', { name: 'Emergency mode' }).click();
    await expect(page.getByRole('heading', { name: 'Approved emergency plan' })).toBeVisible();

    await context.setOffline(true);
    await expect(
      page.getByRole('alert').filter({ hasText: /You are offline\. This plan was loaded at/ }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Family contacted' }).click();
    await expect(page.getByText('1 step waiting to be sent. Keep this screen open.')).toBeVisible();
    await expect(page.getByText(/Family contacted \(waiting to be sent\)/)).toBeVisible();

    await context.setOffline(false);
    await expect(page.getByText(/waiting to be sent/)).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByRole('button', { name: /Family contacted Recorded at \d\d:\d\d/ })).toBeVisible();

    await page.getByRole('button', { name: 'End emergency mode' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'End emergency mode' }).click();
    await expect(page.getByRole('heading', { level: 1, name: /^Incident INC-/ })).toBeVisible();
    expect(csp).toEqual([]);
  });

  test('after sign-out no school or health data is left in Cache Storage, IndexedDB or web storage', async ({
    page,
  }) => {
    await signIn(page, TEACHER);
    await nav(page).getByRole('link', { name: 'Students' }).click();
    await page.getByRole('button', { name: /Open Ada/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: /Ada Example/ })).toBeVisible();

    await page.getByRole('button', { name: /Account menu for/ }).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login/);

    const left = await page.evaluate(async () => {
      const cacheEntries = [];
      for (const name of await caches.keys()) {
        const cache = await caches.open(name);
        for (const req of await cache.keys()) {
          const body = await (await cache.match(req)).text();
          cacheEntries.push({ name, url: req.url, hasAda: body.includes('Ada') });
        }
      }
      return {
        cacheEntries,
        databases: (await indexedDB.databases()).map((d) => d.name),
        local: JSON.stringify({ ...localStorage }),
        session: JSON.stringify({ ...sessionStorage }),
      };
    });
    expect(left.cacheEntries.every((e) => e.name.startsWith('workbox-precache'))).toBe(true);
    expect(left.cacheEntries.some((e) => e.hasAda || e.url.includes('/api/'))).toBe(false);
    // Workbox keeps its own precache bookkeeping database; nothing else may exist.
    expect(left.databases.filter((d) => d !== 'workbox-expiration')).toEqual([]);
    expect(left.local).not.toMatch(/Ada|allerg|peanut/i);
    expect(left.session).not.toMatch(/Ada|allerg|peanut/i);
  });
});
