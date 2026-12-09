import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

export const password = () => process.env.E2E_PASSWORD ?? '';

export async function signIn(page, email, pw = password()) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel(/^Password/).fill(pw);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

/** Latest captured email to `to` (MAIL_TRANSPORT=file), polled until it arrives. */
export async function latestMailTo(to) {
  const dir = process.env.E2E_MAIL_DIR ?? '';
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const files = (await readdir(dir)).sort().reverse();
    for (const f of files) {
      const mail = JSON.parse(await readFile(join(dir, f), 'utf8'));
      if (mail.to === to) return mail;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`No email to ${to}`);
}

export const linkFrom = (mail) => {
  const m = mail.text.match(/https?:\/\/\S+/);
  if (!m) throw new Error('No link in email');
  return new URL(m[0]).pathname;
};

/** Serious and critical WCAG A/AA violations fail the test. */
export async function expectNoA11yViolations(page) {
  // Scan the settled page: fade-in animations (toasts, dialogs) briefly lower measured contrast.
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity),
  );
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const bad = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
}
