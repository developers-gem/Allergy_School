import { expect, test } from '@playwright/test';
import { expectNoA11yViolations, signIn } from './helpers.js';

// Seed data (all fictional): Ada Example (DEMO-0001) in Room 21 has a verified Peanut allergy, an
// unverified Sesame allergy and an approved plan (version 1). The teacher is assigned to Room 21 and
// the guardian is linked to Ada.
const NURSE = 'nurse@example.test';
const TEACHER = 'teacher@example.test';
const GUARDIAN = 'guardian@example.test';
const DRAFT_TEXT = 'E2E draft: give the auto-injector, call 911, then the nurse.';
const PDF = Buffer.from('%PDF-1.4\n% fictional e2e document\n%%EOF\n');

async function openAda(page, tab) {
  await page.getByRole('link', { name: 'Students' }).first().click();
  await page.getByRole('button', { name: /Open Ada/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: /Ada Example/ })).toBeVisible();
  if (tab)
    await page.getByRole('navigation', { name: 'Student sections' }).getByRole('link', { name: tab }).click();
}

test.describe.serial('allergy records and emergency plans', () => {
  test('nurse records and verifies an allergy', async ({ page }) => {
    await signIn(page, NURSE);
    await openAda(page, 'Allergies');
    await expect(page.getByRole('heading', { name: 'Peanut' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Sesame' })).toBeVisible();

    await page.getByRole('button', { name: 'Add allergy' }).click();
    const drawer = page.getByRole('dialog', { name: 'Add allergy' });
    await drawer.getByLabel(/^Allergen/).fill('Milk');
    await drawer.getByLabel('Level stated').selectOption('moderate');
    await drawer.getByLabel('Documented symptoms').fill('FICTIONAL: stomach pain');
    await drawer.getByLabel('Source').selectOption('physician_form');
    await drawer
      .locator('input[type=file]')
      .setInputFiles({ name: 'milk-form.pdf', mimeType: 'application/pdf', buffer: PDF });
    await expect(drawer.getByText('milk-form.pdf uploaded.')).toBeVisible();
    await drawer.getByRole('button', { name: 'Add allergy' }).click();
    await expect(drawer).toBeHidden();
    await expect(page.getByRole('heading', { name: 'Milk' })).toBeVisible();

    await page.getByRole('button', { name: 'Verify Milk' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Verify' }).click();
    const milk = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Milk' }) });
    await expect(milk.getByText('Verified', { exact: true })).toBeVisible();
    await expect(milk.getByText('Moderate (as recorded)')).toBeVisible();
    await expectNoA11yViolations(page);
  });

  test('nurse drafts a new plan version and submits it', async ({ page }) => {
    await signIn(page, NURSE);
    await openAda(page, 'Emergency plan');
    await expect(page.getByText('Approved plan in use')).toBeVisible();
    await page.getByRole('button', { name: 'Start new version' }).click();
    const form = page.getByRole('form', { name: 'Plan draft' });
    await form.getByLabel('What to do: paragraph 1').fill(DRAFT_TEXT);
    await form.getByLabel('What changed in this version').fill('E2E: clearer first step');
    await form
      .locator('input[type=file]')
      .setInputFiles({ name: 'signed-plan.pdf', mimeType: 'application/pdf', buffer: PDF });
    await expect(form.getByText('signed-plan.pdf uploaded.')).toBeVisible();
    await form.getByRole('button', { name: 'Create draft' }).click();
    await expect(page.getByRole('heading', { name: 'Version 2 — draft' })).toBeVisible();

    await page.getByRole('button', { name: 'Compare with approved' }).click();
    await expect(page.getByText('0 added, 1 changed, 0 removed.')).toBeVisible();
    await expect(page.locator('ins', { hasText: DRAFT_TEXT })).toBeVisible();
    await expectNoA11yViolations(page);

    await page.getByRole('button', { name: 'Submit for approval' }).click();
    await expect(page.getByRole('heading', { name: 'Version 2 — submitted' })).toBeVisible();
  });

  test('before approval, the guardian and teacher still see only version 1', async ({ page }) => {
    await signIn(page, GUARDIAN);
    await page.getByRole('link', { name: /Ada Example/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Ada Example' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Version 1', exact: true })).toBeVisible();
    await expect(page.getByText(DRAFT_TEXT)).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Milk' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Sesame' })).toHaveCount(0);
    await expectNoA11yViolations(page);

    await page.context().clearCookies();
    await signIn(page, TEACHER);
    await openAda(page, 'Emergency plan');
    await expect(page.getByRole('heading', { name: 'Version 1', exact: true })).toBeVisible();
    await expect(page.getByText(DRAFT_TEXT)).toHaveCount(0);
    await expect(page.getByRole('button', { name: /start new version|approve/i })).toHaveCount(0);
    await page
      .getByRole('navigation', { name: 'Student sections' })
      .getByRole('link', { name: 'Allergies' })
      .click();
    await expect(page.getByRole('heading', { name: 'Peanut' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Sesame' })).toHaveCount(0);
    await expect(
      page.getByRole('navigation', { name: 'Student sections' }).getByRole('link', { name: 'History' }),
    ).toHaveCount(0);
  });

  test('nurse approves version 2', async ({ page }) => {
    await signIn(page, NURSE);
    await openAda(page, 'Emergency plan');
    await page.getByRole('button', { name: 'Approve', exact: true }).click();
    const drawer = page.getByRole('dialog', { name: 'Approve version 2' });
    await drawer.getByLabel(/^Signed by/).fill('Dr. Example (FICTIONAL)');
    await drawer.getByLabel('Credential').fill('MD');
    const nextYear = new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10);
    await drawer.getByLabel(/^Review by/).fill(nextYear);
    await drawer.getByRole('checkbox', { name: /matches the signed source plan/ }).click();
    await expectNoA11yViolations(page);
    await drawer.getByRole('button', { name: 'Approve and publish' }).click();
    await expect(drawer).toBeHidden();
    await expect(page.getByRole('heading', { name: 'Version 2 — submitted' })).toHaveCount(0);
    await expect(page.getByText('Approved plan in use')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Version 2', exact: true })).toBeVisible();
    await expect(page.getByText('Superseded').first()).toBeVisible();

    await page
      .getByRole('navigation', { name: 'Student sections' })
      .getByRole('link', { name: 'History' })
      .click();
    await expect(page.getByText('Plan approved').first()).toBeVisible();
    await expect(page.getByText('Allergy verified').first()).toBeVisible();
    await expectNoA11yViolations(page);
  });

  test('after approval, the guardian and teacher see version 2', async ({ page }) => {
    await signIn(page, GUARDIAN);
    await page.getByRole('link', { name: /Ada Example/ }).click();
    await expect(page.getByRole('heading', { name: 'Version 2', exact: true })).toBeVisible();
    await expect(page.getByText(DRAFT_TEXT)).toBeVisible();

    await page.context().clearCookies();
    await signIn(page, TEACHER);
    await openAda(page, 'Emergency plan');
    await expect(page.getByRole('heading', { name: 'Version 2', exact: true })).toBeVisible();
    await expect(page.getByText(DRAFT_TEXT)).toBeVisible();
    await page.getByRole('link', { name: 'Print' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Emergency plan: Ada Example' })).toBeVisible();
    await expect(page.getByRole('cell', { name: 'Peanut', exact: true })).toBeVisible();
    await expect(page.getByText(DRAFT_TEXT)).toBeVisible();
    await expectNoA11yViolations(page);
  });

  test('a guardian update goes through the nurse before it changes the record', async ({ page }) => {
    await signIn(page, GUARDIAN);
    await page.getByRole('link', { name: /Ada Example/ }).click();
    await page.getByRole('button', { name: 'Tell the nurse about an allergy' }).click();
    const drawer = page.getByRole('dialog', { name: 'Send an update to the nurse' });
    await drawer.getByLabel(/^Allergen/).fill('Kiwi');
    await drawer.getByLabel('Documented symptoms').fill('FICTIONAL: itchy mouth');
    await drawer.getByLabel('Message to the nurse (optional)').fill('Noticed last weekend');
    await expectNoA11yViolations(page);
    await drawer.getByRole('button', { name: 'Send for review' }).click();
    await expect(drawer).toBeHidden();
    await expect(page.getByText('Add an allergy: Kiwi')).toBeVisible();
    await expect(page.getByText('Waiting for review')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Kiwi' })).toHaveCount(0);

    await page.context().clearCookies();
    await signIn(page, NURSE);
    await page.getByRole('link', { name: 'Family updates' }).click();
    await page.getByRole('button', { name: 'Open update for Ada Example' }).click();
    const review = page.getByRole('dialog', { name: 'Family update' });
    await expect(review.getByText('Noticed last weekend')).toBeVisible();
    await review.getByRole('checkbox', { name: /Mark verified when applying/ }).click();
    await expectNoA11yViolations(page);
    await review.getByRole('button', { name: 'Apply to record' }).click();
    await expect(review).toBeHidden();
    await expect(page.getByText('Nothing waiting for review')).toBeVisible();

    await page.context().clearCookies();
    await signIn(page, GUARDIAN);
    await page.getByRole('link', { name: /Ada Example/ }).click();
    await expect(page.getByRole('heading', { name: 'Kiwi' })).toBeVisible();
    await expect(page.getByText('Applied')).toBeVisible();
  });
});
