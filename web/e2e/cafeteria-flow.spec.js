import { expect, test } from '@playwright/test';
import { expectNoA11yViolations, latestMailTo, signIn } from './helpers.js';

// Seed data (all fictional): Ada Example (DEMO-0001, Room 21) has a VERIFIED Peanut allergy and an
// UNVERIFIED Sesame allergy. Today's menu has "Satay noodle bowl (FICTIONAL)". The development AI
// provider is the deterministic mock.
const CAFETERIA = 'cafeteria@example.test';
const NURSE = 'nurse@example.test';
const LABEL = 'Rice noodles, peanut sauce (peanuts, soy sauce), sesame oil, carrots.\nMay contain tree nuts.';
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(64, 1),
]);

test.describe.serial('cafeteria label review and nurse escalation', () => {
  test('cafeteria reviews a label, the matcher flags the verified peanut allergy, and escalates', async ({
    page,
  }) => {
    await signIn(page, CAFETERIA);
    await page.getByRole('link', { name: 'Menu' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Cafeteria' })).toBeVisible();
    // Roster: allergen names only, verified only.
    const roster = page
      .getByRole('region', { name: 'Students with verified allergies' })
      .or(page.locator('section', { hasText: 'Students with verified allergies' }));
    await expect(roster.getByText('Ada E.')).toBeVisible();
    await expect(roster.getByText('Sesame')).toHaveCount(0);
    await expectNoA11yViolations(page);

    await page.getByRole('button', { name: /Review label for Satay noodle bowl/ }).click();
    await expect(page.getByText(/For Satay noodle bowl \(FICTIONAL\)/)).toBeVisible();
    await page.getByLabel(/^Product name/).fill('Satay sauce (FICTIONAL)');
    await page.getByLabel(/^Ingredient list/).fill(LABEL);
    await expectNoA11yViolations(page);
    await page.getByRole('button', { name: 'Continue' }).click();

    // The AI draft is framed as unreviewed, with provenance.
    await expect(page.getByRole('heading', { name: 'AI draft: not reviewed' })).toBeVisible();
    await expect(page.getByText(/ingredient-extraction@1/)).toBeVisible();
    await expectNoA11yViolations(page);

    await page.getByRole('button', { name: 'Copy AI draft into the form' }).click();
    await expect(page.getByLabel(/^Allergen statement/)).toHaveValue(/May contain tree nuts/);
    await page.getByRole('checkbox', { name: /I read the whole label/ }).click();
    await page.getByRole('button', { name: 'Confirm and check allergies' }).click();
    await expect(page.getByText('Confirm that you checked the AI draft.')).toBeVisible();
    await page.getByRole('checkbox', { name: /I checked the AI draft/ }).click();
    await page.getByRole('button', { name: 'Confirm and check allergies' }).click();

    // Deterministic match against the verified allergy only (sesame is unverified).
    const check = page.locator('section', { hasText: 'Allergy check' });
    await expect(check.getByText(/possible allergen match/)).toBeVisible();
    const ada = check.getByRole('listitem').filter({ hasText: 'Ada E.' });
    await expect(ada.getByText('Peanut', { exact: true })).toBeVisible();
    await expect(check.getByText(/Sesame/)).toHaveCount(0);
    await expect(page.getByRole('radio', { name: /No listed allergen found/ })).toBeDisabled();
    await expect(page.locator('body')).not.toContainText(/\bsafe\b/i);
    await expectNoA11yViolations(page);

    await page.getByRole('radio', { name: /Escalated to the school nurse/ }).check();
    await page.getByLabel(/^Notes/).fill('E2E: please confirm before lunch');
    await page.getByRole('button', { name: 'Escalate to the nurse' }).click();
    const recorded = page.locator('section', { hasText: 'Recorded decision' });
    await expect(recorded.getByText(/CAF-\d{4}-\d{6}/)).toBeVisible();
    await expect(recorded.getByText('Nurse escalation: Open')).toBeVisible();

    const mail = await latestMailTo(NURSE);
    expect(mail.subject).toMatch(/cafeteria review needs the nurse/i);
    expect(mail.text).not.toMatch(/peanut|Ada/i);

    // The menu shows the latest outcome.
    await page.getByRole('link', { name: 'Menu' }).click();
    await expect(
      page.getByRole('row', { name: /Satay noodle bowl/ }).getByText('Escalated to nurse'),
    ).toBeVisible();
  });

  test('nurse acknowledges and resolves the escalation', async ({ page }) => {
    await signIn(page, NURSE);
    await page.getByRole('link', { name: 'Cafeteria escalations' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Cafeteria escalations' })).toBeVisible();
    await expectNoA11yViolations(page);
    await page
      .getByRole('button', { name: /Open escalation CAF-/ })
      .first()
      .click();
    const drawer = page.getByRole('dialog');
    await expect(drawer.getByText('E2E: please confirm before lunch')).toBeVisible();
    await expect(drawer.getByText('Ada E.')).toBeVisible();
    await drawer.getByRole('button', { name: 'Acknowledge' }).click();
    await expect(drawer.getByText('Acknowledged', { exact: true })).toBeVisible();
    await expectNoA11yViolations(page);
    await drawer.getByLabel(/^Resolution/).fill('E2E: do not serve to Ada E.; alternative provided.');
    await drawer.getByRole('button', { name: 'Resolve' }).click();
    await expect(drawer).toBeHidden();
    await expect(page.getByText('No escalations')).toBeVisible();
    await page.getByLabel('Status').selectOption('resolved');
    await expect(page.getByRole('button', { name: /Open escalation CAF-/ })).toHaveCount(1);
  });

  test('a label photo upload works; the development provider says it cannot read photos', async ({
    page,
  }) => {
    await signIn(page, CAFETERIA);
    await page.getByRole('link', { name: 'Menu' }).click();
    await page.getByRole('link', { name: 'Review a label' }).click();
    await page.getByRole('radio', { name: /Photo of the label/ }).check();
    await page
      .getByLabel('Label photo')
      .setInputFiles({ name: 'label.png', mimeType: 'image/png', buffer: PNG });
    await expect(page.getByText('label.png uploaded.')).toBeVisible();
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('heading', { name: 'AI draft: not reviewed' })).toBeVisible();
    await expect(page.getByText(/cannot read photos/)).toBeVisible();
    await expect(page.getByRole('button', { name: /Open\s*Label photo/ })).toBeVisible();
    await expectNoA11yViolations(page);
  });
});
