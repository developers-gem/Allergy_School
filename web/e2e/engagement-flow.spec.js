import { expect, test } from '@playwright/test';
import { expectNoA11yViolations, signIn } from './helpers.js';

// Seed data (all fictional): Ada Example has an approved plan (a paragraph mentions "trouble
// breathing"); the guardian is linked to Ada; the teacher is assigned the seeded training course.
// The AI provider is the deterministic development mock.
const NURSE = 'nurse@example.test';
const TEACHER = 'teacher@example.test';
const GUARDIAN = 'guardian@example.test';
const ADMIN = 'school.admin@example.test';
const QUESTION = 'What should we do if Ada has trouble breathing?';
const ANSWER =
  'NURSE-REVIEWED: the plan lists trouble breathing as a warning sign. Follow the steps in the plan.';

const nav = (page) => page.getByRole('navigation', { name: 'Main' });

async function switchUser(page, email) {
  await page.context().clearCookies();
  await signIn(page, email);
}

test.describe.serial('plan questions', () => {
  test('a guardian asks about the plan from their home page', async ({ page }) => {
    await signIn(page, GUARDIAN);
    await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
    await expectNoA11yViolations(page);
    await page.getByRole('link', { name: 'Ada Example' }).click();
    await page.getByLabel(/Your question/).fill(QUESTION);
    await page.getByRole('button', { name: 'Send question' }).click();
    await expect(page.getByText(QUESTION)).toBeVisible();
    await expect(page.getByText('Waiting for the nurse')).toBeVisible();
    await expectNoA11yViolations(page);
  });

  test('the nurse drafts with AI, edits and releases; the guardian reads only the released answer', async ({
    page,
  }) => {
    await signIn(page, NURSE);
    await nav(page).getByRole('link', { name: 'Plan questions' }).click();
    await page.getByRole('button', { name: 'Open question about Ada Example' }).click();
    await expect(page.getByText(QUESTION)).toBeVisible();
    await page.getByRole('button', { name: 'Suggest an answer with AI' }).click();
    const suggestion = page.getByRole('region', { name: 'AI suggestion: not reviewed' });
    await expect(suggestion).toBeVisible();
    await expect(suggestion.getByText(/trouble breathing/)).toBeVisible();
    await expect(
      page.getByRole('checkbox', { name: /Cite this paragraph\s?: FICTIONAL EXAMPLE: coughing/ }),
    ).toBeChecked();
    await expectNoA11yViolations(page);
    await page.getByLabel(/Answer to the family/).fill(ANSWER);
    await expect(page.getByRole('button', { name: 'Release to family' })).toBeDisabled();
    await page.getByRole('button', { name: 'Save answer' }).click();
    await expect(page.getByRole('button', { name: 'Release to family' })).toBeEnabled();

    // Saved but not released: the family still sees nothing.
    await switchUser(page, GUARDIAN);
    await page.getByRole('link', { name: 'Ada Example' }).click();
    await expect(page.getByText(QUESTION)).toBeVisible();
    await expect(page.getByText(ANSWER)).toHaveCount(0);
    await expect(page.getByText(/The approved plan says/)).toHaveCount(0);

    await switchUser(page, NURSE);
    await nav(page).getByRole('link', { name: 'Plan questions' }).click();
    await page.getByRole('button', { name: 'Open question about Ada Example' }).click();
    await page.getByRole('button', { name: 'Release to family' }).click();
    await expect(page.getByRole('heading', { name: 'Released answer' })).toBeVisible();

    await switchUser(page, GUARDIAN);
    await page.getByRole('link', { name: 'Ada Example' }).click();
    await expect(page.getByText(ANSWER)).toBeVisible();
    await expect(page.getByText('Answered', { exact: true })).toBeVisible();
    await expect(
      page.getByText('FICTIONAL EXAMPLE: coughing, wheezing or trouble breathing.').last(),
    ).toBeVisible();
    await expect(page.getByText(/The approved plan says/)).toHaveCount(0);
    await nav(page).getByRole('link', { name: 'Notifications' }).click();
    await expect(page.getByRole('button', { name: /Your question was answered/ })).toBeVisible();
    await expectNoA11yViolations(page);
  });
});

test('a staff member completes a quiz and sees the completion record', async ({ page }) => {
  await signIn(page, TEACHER);
  await nav(page).getByRole('link', { name: 'My training' }).click();
  await expectNoA11yViolations(page);
  await page.getByRole('link', { name: 'Allergy awareness basics (FICTIONAL)' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Allergy awareness basics (FICTIONAL)' }),
  ).toBeVisible();
  await page.getByLabel(/Follow the child’s approved emergency plan/).check();
  await page.getByLabel('Hives').check();
  await page.getByLabel('Swelling of the lips').check();
  await page.getByLabel(/No, treat it as unsafe/).check();
  await expectNoA11yViolations(page);
  await page.getByRole('button', { name: 'Submit answers' }).click();
  await expect(page.getByText('You passed')).toBeVisible();
  await page.getByRole('link', { name: /^TRN-\d{4}-\d{6}$/ }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: /^Completion record TRN-\d{4}-\d{6}$/ }),
  ).toBeVisible();
  await expect(page.getByText('100%')).toBeVisible();
  await expectNoA11yViolations(page);
  await nav(page).getByRole('link', { name: 'My training' }).click();
  await expect(page.getByText('Completed', { exact: true })).toBeVisible();
});

test('messages between a family and the school', async ({ page }) => {
  await signIn(page, GUARDIAN);
  await nav(page).getByRole('link', { name: 'Messages' }).click();
  await page.getByRole('button', { name: 'New conversation' }).click();
  const drawer = page.getByRole('dialog', { name: 'New conversation' });
  await drawer.getByLabel(/^Child/).selectOption({ label: 'Ada Example' });
  await drawer.getByLabel(/^Subject/).fill('Field trip lunch (fictional)');
  await drawer.getByLabel(/^Message/).fill('Will the nurse come on the fictional field trip?');
  await expectNoA11yViolations(page);
  await drawer.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByRole('heading', { name: 'Field trip lunch (fictional)' })).toBeVisible();

  await switchUser(page, NURSE);
  await expect(page.getByRole('link', { name: /Notifications, \d+ unread/ })).toBeVisible();
  await nav(page).getByRole('link', { name: 'Messages' }).click();
  await page.getByRole('link', { name: /Field trip lunch \(fictional\)/ }).click();
  await expect(page.getByText('Will the nurse come on the fictional field trip?')).toBeVisible();
  await page.getByLabel(/^Reply/).fill('Yes, the nurse will come along.');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Yes, the nurse will come along.')).toBeVisible();
  await expectNoA11yViolations(page);

  await switchUser(page, GUARDIAN);
  await nav(page).getByRole('link', { name: 'Messages' }).click();
  await page.getByRole('link', { name: /Field trip lunch \(fictional\)/ }).click();
  await expect(page.getByText('Yes, the nurse will come along.')).toBeVisible();
});

test('a plan translation is checked for fidelity before families see it', async ({ page }) => {
  await signIn(page, NURSE);
  await page.getByRole('link', { name: 'Students' }).first().click();
  await page.getByRole('button', { name: /Open Ada/ }).click();
  await page
    .getByRole('navigation', { name: 'Student sections' })
    .getByRole('link', { name: 'Translations' })
    .click();
  await page.getByLabel('Language').selectOption('es');
  await page.getByRole('button', { name: 'Start translation' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Spanish translation of the emergency plan' }),
  ).toBeVisible();
  await expect(page.getByText('Every paragraph is ready')).toBeVisible();

  // Adding a number the original does not contain is flagged and blocks approval.
  const para = page.getByRole('article', { name: /^Paragraph: FICTIONAL EXAMPLE: call emergency services/ });
  await para
    .getByLabel('Paragraph in Spanish')
    .fill('EJEMPLO FICTICIO: llame al 112, luego a la familia y a la enfermera.');
  await para.getByRole('button', { name: /Save/ }).click();
  await expect(para.getByText('Numbers differ from the original')).toBeVisible();
  await expect(page.getByText(/1 paragraph needs attention/)).toBeVisible();
  await expectNoA11yViolations(page);
  await para
    .getByLabel('Paragraph in Spanish')
    .fill('EJEMPLO FICTICIO: llame a los servicios de emergencia, luego a la familia y a la enfermera.');
  await para.getByRole('button', { name: /Save/ }).click();
  await expect(page.getByText('Every paragraph is ready')).toBeVisible();

  await page.getByRole('button', { name: 'Approve translation' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText('Approved, not released')).toBeVisible();
  await page.getByRole('button', { name: 'Release to family' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Release' }).click();
  await expect(page.getByText('Released to families')).toBeVisible();

  await switchUser(page, GUARDIAN);
  await page.getByRole('link', { name: 'Ada Example' }).click();
  await expect(page.getByRole('heading', { name: 'Plan in your language' })).toBeVisible();
  await expect(
    page.getByText(
      'EJEMPLO FICTICIO: llame a los servicios de emergencia, luego a la familia y a la enfermera.',
    ),
  ).toBeVisible();
  await expectNoA11yViolations(page);
});

test('training admin screens are accessible', async ({ page }) => {
  await signIn(page, ADMIN);
  await nav(page).getByRole('link', { name: 'Training admin' }).click();
  await expect(page.getByRole('link', { name: 'Allergy awareness basics (FICTIONAL)' })).toBeVisible();
  await expectNoA11yViolations(page);
  await page
    .getByRole('navigation', { name: 'Training admin sections' })
    .getByRole('link', { name: 'Compliance' })
    .click();
  await expect(page.getByRole('table', { name: 'Training compliance' })).toBeVisible();
  await expectNoA11yViolations(page);
  await page.getByRole('link', { name: 'New course' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'New course' })).toBeVisible();
  await expectNoA11yViolations(page);
});
