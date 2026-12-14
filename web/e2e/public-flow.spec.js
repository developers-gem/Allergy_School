import { expect, test } from '@playwright/test';
import { expectNoA11yViolations, signIn } from './helpers.js';

// Public home page at "/" (based on the prototype's landing page). Seed data is fictional.
test('signed-out visitors see the home page, and its buttons lead to sign-in', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: /allergy-safe/ })).toBeVisible();
  await expect(page).toHaveTitle(/Allergy School/);
  await expectNoA11yViolations(page);

  await page.getByRole('link', { name: 'How access works' }).click();
  await expect(page).toHaveURL(/#how-access-works$/);
  await expect(page.getByRole('heading', { name: 'How access works' })).toBeInViewport();

  await page.getByRole('link', { name: 'Get started' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
});

test('the home page has no horizontal scroll on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: /allergy-safe/ })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await expectNoA11yViolations(page);
});

test('signed-in users opening "/" go to their school, not the home page', async ({ page }) => {
  await signIn(page, 'teacher@example.test');
  await page.goto('/');
  await expect(page).toHaveURL(/\/s\/[^/]+/);
  await expect(page.getByRole('heading', { name: /allergy-safe/ })).toHaveCount(0);
});
