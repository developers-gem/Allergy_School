import { expect, test } from '@playwright/test';
import { expectNoA11yViolations, signIn } from './helpers.js';

// Seed data (all fictional): the teacher is assigned to Room 21, which includes Ada Example; Ada has
// an approved plan and is linked to the guardian. The AI provider is the deterministic mock.
const NURSE = 'nurse@example.test';
const TEACHER = 'teacher@example.test';
const GUARDIAN = 'guardian@example.test';
const REVIEWED = 'INCIDENT-REPORT-TEXT: emergency mode was used at lunch and the steps were recorded.';
const SUMMARY = 'FAMILY SUMMARY (fictional): staff followed the approved plan and paramedics took over.';

const nav = (page) => page.getByRole('navigation', { name: 'Main' });

async function switchUser(page, email) {
  await page.context().clearCookies();
  await signIn(page, email);
}

test.describe.serial('emergency mode to signed report', () => {
  test('a teacher starts emergency mode from the student page, records steps and ends it', async ({
    page,
  }) => {
    await signIn(page, TEACHER);
    await nav(page).getByRole('link', { name: 'Students' }).click();
    await page.getByRole('button', { name: /Open Ada/ }).click();
    await page.getByRole('button', { name: 'Emergency mode' }).click();

    await expect(page.getByRole('heading', { level: 1, name: 'Ada Example' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Approved emergency plan' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Timeline' })).toBeVisible();
    await expectNoA11yViolations(page);

    await page.getByRole('button', { name: 'Emergency services called' }).click();
    await expect(
      page.getByRole('button', { name: /Emergency services called Recorded at \d\d:\d\d/ }),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Epinephrine given' }).click();
    const dialog = page.getByRole('alertdialog');
    await dialog.getByLabel(/Device or product/).fill('Auto-injector 0.3 mg (fictional)');
    await expectNoA11yViolations(page);
    await dialog.getByRole('button', { name: 'Record now' }).click();
    await expect(
      page.getByText(/Epinephrine given · device: Auto-injector 0\.3 mg \(fictional\)/),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Handed over' }).click();
    await page
      .getByRole('alertdialog')
      .getByLabel(/Who took over/)
      .fill('Paramedics (fictional)');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Record now' }).click();
    await expect(page.getByText(/Handed over · to: Paramedics \(fictional\)/)).toBeVisible();

    await page.getByRole('button', { name: 'End emergency mode' }).click();
    await page
      .getByRole('alertdialog')
      .getByLabel(/How it ended/)
      .fill('Paramedics took over.');
    await page.getByRole('alertdialog').getByRole('button', { name: 'End emergency mode' }).click();
    await expect(page.getByRole('heading', { level: 1, name: /^Incident INC-\d{4}-\d{6}$/ })).toBeVisible();
    await expect(
      page.getByText('The school nurse is reviewing this incident and will write the report.'),
    ).toBeVisible();
    await expectNoA11yViolations(page);
  });

  test('the nurse drafts the report with AI, edits it, shares a summary and signs it', async ({ page }) => {
    await signIn(page, NURSE);
    await nav(page).getByRole('link', { name: 'Incidents' }).click();
    await expectNoA11yViolations(page);
    await page
      .getByRole('button', { name: /^Open INC-\d{4}-\d{6} about Ada Example$/ })
      .first()
      .click();
    await page.getByRole('button', { name: 'Draft the report with AI' }).click();
    const draft = page.getByRole('region', { name: 'AI draft: not reviewed' });
    await expect(draft).toBeVisible();
    await expect(draft.getByText(/staff recorded that emergency services were called/)).toBeVisible();
    await expect(draft.getByText('(Entries 2)')).toBeVisible();
    await expectNoA11yViolations(page);

    await page.getByRole('textbox', { name: 'Overview' }).fill(REVIEWED);
    await page.getByLabel(/Summary to share with the family/).fill(SUMMARY);
    await expect(page.getByRole('button', { name: 'Sign report' })).toBeDisabled();
    await page.getByRole('button', { name: 'Save report' }).click();
    await expect(page.getByRole('button', { name: 'Sign report' })).toBeEnabled();

    // Not signed yet: the family sees that an incident is being reviewed, and nothing else.
    await switchUser(page, GUARDIAN);
    await page.getByRole('link', { name: 'Ada Example' }).click();
    await expect(page.getByRole('heading', { name: 'Incidents at school' })).toBeVisible();
    await expect(page.getByText('The school is reviewing it')).toBeVisible();
    await expect(page.getByText(SUMMARY)).toHaveCount(0);
    await expect(page.getByText(/INCIDENT-REPORT-TEXT|staff recorded that/)).toHaveCount(0);

    await switchUser(page, NURSE);
    await nav(page).getByRole('link', { name: 'Incidents' }).click();
    await page
      .getByRole('button', { name: /^Open INC-\d{4}-\d{6} about Ada Example$/ })
      .first()
      .click();
    await page.getByRole('button', { name: 'Sign report' }).click();
    const sign = page.getByRole('alertdialog');
    await sign.getByRole('checkbox', { name: /I reviewed this report against the recorded events/ }).click();
    await sign.getByRole('button', { name: 'Sign' }).click();
    await expect(page.getByRole('heading', { name: 'Signed report' })).toBeVisible();
    await expect(page.getByText(REVIEWED)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save report' })).toHaveCount(0);
    await expectNoA11yViolations(page);
  });

  test('the guardian reads only the summary the nurse shared', async ({ page }) => {
    await signIn(page, GUARDIAN);
    await expect(page.getByText(/1 incident recorded at school/)).toBeVisible();
    await page.getByRole('link', { name: 'Ada Example' }).click();
    await expect(page.getByText('Reviewed by the school', { exact: true })).toBeVisible();
    await expect(page.getByText(SUMMARY)).toBeVisible();
    await expect(
      page.getByText(/INCIDENT-REPORT-TEXT|staff recorded that|Paramedics took over\./),
    ).toHaveCount(0);
    await expectNoA11yViolations(page);
    await nav(page).getByRole('link', { name: 'Notifications' }).click();
    await expect(page.getByRole('button', { name: /The school shared an incident summary/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /The school recorded an incident/ })).toBeVisible();
  });
});

test('staff report a near miss after the fact', async ({ page }) => {
  await signIn(page, TEACHER);
  await nav(page).getByRole('link', { name: 'Incidents' }).click();
  await page.getByRole('button', { name: 'Report an incident' }).click();
  const drawer = page.getByRole('dialog', { name: 'Report an incident' });
  await drawer.getByRole('searchbox', { name: 'Child’s name' }).fill('Ben');
  await drawer.getByRole('button', { name: /Choose Ben Sample/ }).click();
  await drawer.getByLabel(/^Category/).selectOption({ label: 'Near miss' });
  await drawer
    .getByLabel(/^What happened/)
    .fill('A snack with a listed allergen was stopped before it was eaten (fictional).');
  await expectNoA11yViolations(page);
  await drawer.getByRole('button', { name: 'Send report' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /^Incident INC-/ })).toBeVisible();
  await expect(page.getByText('Near miss', { exact: false }).first()).toBeVisible();
});

test('drills are scheduled and recorded per class', async ({ page }) => {
  await signIn(page, NURSE);
  await nav(page).getByRole('link', { name: 'Drills' }).click();
  await expect(page.getByRole('cell', { name: 'Lunch-time allergy response (FICTIONAL)' })).toBeVisible();
  await expectNoA11yViolations(page);
  await page.getByRole('button', { name: 'Schedule a drill' }).click();
  const drawer = page.getByRole('dialog', { name: 'Schedule a drill' });
  await drawer.getByLabel(/^Class/).selectOption({ label: 'Room 12' });
  await drawer.getByLabel(/^Date/).fill('2026-01-15');
  await drawer.getByLabel(/^Scenario/).fill('Classroom snack response (fictional)');
  await drawer.getByRole('button', { name: 'Schedule' }).click();
  await expect(
    page.getByRole('row', { name: /Classroom snack response \(fictional\).*Overdue/ }),
  ).toBeVisible();
  await page.getByRole('button', { name: /^Record\s?: Room 12, 2026-01-15$/ }).click();
  const rec = page.getByRole('dialog', { name: 'Record a drill' });
  await rec.getByLabel(/^Date held/).fill('2026-01-16');
  await rec.getByLabel(/^Duration in minutes/).fill('15');
  await rec.getByLabel(/^People taking part/).fill('22');
  await expectNoA11yViolations(page);
  await rec.getByRole('button', { name: 'Save record' }).click();
  await expect(
    page.getByRole('row', { name: /Classroom snack response \(fictional\).*Recorded/ }),
  ).toBeVisible();
});
