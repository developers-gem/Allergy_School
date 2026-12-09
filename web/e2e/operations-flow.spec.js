import { expect, test } from '@playwright/test';
import { expectNoA11yViolations, signIn } from './helpers.js';

// Seed data (all fictional): Ada Example has an approved plan and is in the teacher's class; Ben
// Sample has none. The AI provider is the deterministic mock. Small counts (< 5) are suppressed.
const ADMIN = 'school.admin@example.test';
const NURSE = 'nurse@example.test';
const TEACHER = 'teacher@example.test';
const CAFETERIA = 'cafeteria@example.test';
const FOLLOW_UP = 'Restock the spare auto-injector in the lunch hall (fictional)';

const nav = (page) => page.getByRole('navigation', { name: 'Main' });

async function switchUser(page, email) {
  await page.context().clearCookies();
  await signIn(page, email);
}

/** @param {any} scope @param {string} first @param {RegExp} name */
async function pickStudent(scope, first, name) {
  await scope.getByRole('searchbox', { name: /Search students/ }).fill(first);
  await scope.getByRole('button', { name }).click();
}

test.describe.serial('incident follow-up to completed task to analytics', () => {
  test('the nurse signs a report and an administrator turns its follow-up into a task', async ({ page }) => {
    await signIn(page, NURSE);
    await nav(page).getByRole('link', { name: 'Incidents' }).click();
    await page.getByRole('button', { name: 'Report an incident' }).click();
    const drawer = page.getByRole('dialog', { name: 'Report an incident' });
    await drawer.getByRole('searchbox', { name: 'Child’s name' }).fill('Ben');
    await drawer.getByRole('button', { name: /Choose Ben Sample/ }).click();
    await drawer.getByLabel(/^Category/).selectOption({ label: 'Near miss' });
    await drawer.getByLabel(/^What happened/).fill('A snack was stopped before it was eaten (fictional).');
    await drawer.getByRole('button', { name: 'Send report' }).click();
    await expect(page.getByRole('heading', { level: 1, name: /^Incident INC-/ })).toBeVisible();

    await page.getByRole('textbox', { name: 'Overview' }).fill('Near miss at snack time (fictional).');
    await page.getByRole('button', { name: 'Add a follow-up' }).click();
    await page.getByRole('textbox', { name: 'Follow-up 1' }).fill(FOLLOW_UP);
    await page.getByRole('button', { name: 'Save report' }).click();
    await page.getByRole('button', { name: 'Sign report' }).click();
    const sign = page.getByRole('alertdialog');
    await sign.getByRole('checkbox', { name: /I reviewed this report against the recorded events/ }).click();
    await sign.getByRole('button', { name: 'Sign' }).click();
    await expect(page.getByRole('heading', { name: 'Signed report' })).toBeVisible();
    // The nurse cannot assign tasks (administrators only, as in the prototype).
    await expect(page.getByRole('button', { name: /^Create task/ })).toHaveCount(0);
    const incidentUrl = page.url();

    await switchUser(page, ADMIN);
    await page.goto(incidentUrl);
    await page.getByRole('button', { name: /^Create task/ }).click();
    const task = page.getByRole('dialog', { name: 'New task' });
    await expect(task.getByLabel(/^Details/)).toHaveValue(FOLLOW_UP);
    await task.getByLabel(/^Owner/).selectOption({ label: 'Casey Teacher (Fictional)' });
    await expectNoA11yViolations(page);
    await task.getByRole('button', { name: 'Create task' }).click();
    await expect(task).toHaveCount(0);

    await nav(page).getByRole('link', { name: 'Tasks' }).click();
    await expect(page.getByRole('link', { name: /^Review documentation: INC-/ })).toBeVisible();
    await expectNoA11yViolations(page);
  });

  test('the owner blocks the task, then completes it', async ({ page }) => {
    await signIn(page, TEACHER);
    await nav(page).getByRole('link', { name: 'Tasks' }).click();
    await page.getByRole('link', { name: /^Review documentation: INC-/ }).click();
    await expect(page.getByText(FOLLOW_UP)).toBeVisible();
    await expect(page.getByRole('link', { name: 'From an incident follow-up' })).toBeVisible();

    await page.getByRole('button', { name: 'Mark blocked' }).click();
    const block = page.getByRole('alertdialog');
    await block.getByLabel(/What is blocking it/).fill('Waiting for the pharmacy delivery (fictional)');
    await expectNoA11yViolations(page);
    await block.getByRole('button', { name: 'Mark blocked' }).click();
    await expect(page.getByText('Blocked by')).toBeVisible();

    await page.getByRole('button', { name: 'Start work' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Start work' }).click();
    await page.getByRole('button', { name: 'Mark completed' }).click();
    const done = page.getByRole('alertdialog');
    await done.getByLabel(/Completion notes/).fill('Restocked (fictional).');
    await done.getByRole('button', { name: 'Mark completed' }).click();
    await expect(page.getByText('Moved from In progress to Completed')).toBeVisible();
    await expect(page.getByText('Moved from Open to Blocked')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start work' })).toHaveCount(0);
    await expectNoA11yViolations(page);
  });

  test('the completion appears in analytics as a suppressed count', async ({ page }) => {
    await signIn(page, ADMIN);
    await nav(page).getByRole('link', { name: 'Analytics' }).click();
    const card = page.locator('section', {
      has: page.getByRole('heading', { name: 'Completed tasks', exact: true }),
    });
    await expect(card.getByText('Fewer than 5').first()).toBeVisible();
    await expect(card.getByRole('img', { name: /Completed tasks: .*fewer than 5/ })).toBeVisible();
    await expectNoA11yViolations(page);
    await page.getByRole('button', { name: 'Show as tables' }).click();
    await expect(page.getByRole('table', { name: 'Completed tasks by day' })).toBeVisible();
    await expectNoA11yViolations(page);
  });
});

test.describe.serial('staff briefing', () => {
  test('the nurse drafts, approves and sends a briefing', async ({ page }) => {
    await signIn(page, NURSE);
    await nav(page).getByRole('link', { name: 'Staff briefings' }).click();
    await page.getByRole('button', { name: 'New briefing' }).click();
    const drawer = page.getByRole('dialog', { name: 'New staff briefing' });
    await pickStudent(drawer, 'Ada', /Ada Example/);
    await drawer.getByLabel(/^Role/).selectOption('Cafeteria staff');
    await drawer.getByRole('button', { name: 'Draft briefing' }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: /Briefing for Cafeteria staff: Ada/ }),
    ).toBeVisible();
    await expect(page.getByRole('region', { name: 'AI labels: not reviewed' })).toBeVisible();
    await expectNoA11yViolations(page);

    await page.getByRole('button', { name: 'Approve briefing' }).click();
    const approve = page.getByRole('alertdialog');
    await approve.getByRole('checkbox', { name: /I am the school nurse/ }).click();
    await approve.getByRole('button', { name: 'Approve' }).click();
    await expect(page.getByRole('heading', { name: 'Send to staff' })).toBeVisible();
    await page.getByRole('checkbox', { name: /Morgan Cafeteria/ }).click();
    await page.getByRole('button', { name: 'Send briefing' }).click();
    await expect(page.getByRole('table', { name: 'Recipients' })).toContainText('Morgan Cafeteria');
    await expectNoA11yViolations(page);
  });

  test('the cafeteria staff member reads and acknowledges it', async ({ page }) => {
    await switchUser(page, CAFETERIA);
    await nav(page).getByRole('link', { name: 'Staff briefings' }).click();
    await page.getByRole('link', { name: /Ada Example/ }).click();
    await expect(page.getByText('FICTIONAL EXAMPLE: hives, swelling of lips or face.')).toBeVisible();
    await expectNoA11yViolations(page);
    await page.getByRole('button', { name: 'I have read this briefing' }).click();
    await expect(page.getByText(/You acknowledged this briefing/)).toBeVisible();
  });
});

test('a teacher asks the plan assistant and sees a cited, unreviewed answer', async ({ page }) => {
  await signIn(page, TEACHER);
  await nav(page).getByRole('link', { name: 'Plan assistant' }).click();
  await pickStudent(page, 'Ada', /Ada Example/);
  await page.getByLabel(/Your question/).fill('What should I watch for with wheezing or trouble breathing?');
  await expectNoA11yViolations(page);
  await page.getByRole('button', { name: 'Ask' }).click();
  const draft = page.getByRole('region', { name: 'AI draft answer: not reviewed by the nurse' });
  await expect(draft).toBeVisible();
  await expect(draft.locator('blockquote')).toContainText(
    'FICTIONAL EXAMPLE: coughing, wheezing or trouble breathing.',
  );
  await expectNoA11yViolations(page);
  await page.getByRole('button', { name: 'Ask the nurse to review' }).click();
  await expect(page.getByText('Waiting for the nurse')).toBeVisible();
});
