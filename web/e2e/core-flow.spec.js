import { expect, test } from '@playwright/test';
import { expectNoA11yViolations, latestMailTo, linkFrom, password, signIn } from './helpers.js';

const ADMIN = 'school.admin@example.test';

test.describe.serial('school administrator core flow', () => {
  const invitee = `new.teacher.${Date.now()}@example.test`;
  let schoolPath = '';

  test('signs in and lands on the school overview', async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/s\/[a-f0-9]{24}$/);
    schoolPath = new URL(page.url()).pathname;
    await expect(page.getByRole('heading', { level: 1, name: /welcome/i })).toBeVisible();
    await expect(page.getByText('Enrolled students')).toBeVisible();
    await expectNoA11yViolations(page);
  });

  test('invites a staff member, who accepts with a new account', async ({ page, browser }) => {
    await signIn(page, ADMIN);
    await page.goto(`${schoolPath}/invitations?new=1&type=staff`);
    const drawer = page.getByRole('dialog', { name: 'Invite people' });
    await drawer.getByLabel('Email').fill(invitee);
    await drawer.getByLabel('Teacher / school staff').check();
    await drawer.getByRole('button', { name: 'Send invitation' }).click();
    await expect(drawer).toBeHidden();
    await expect(page.getByRole('cell', { name: invitee })).toBeVisible();

    const link = linkFrom(await latestMailTo(invitee));
    expect(link).toMatch(/^\/invite\//);

    const ctx = await browser.newContext();
    const guest = await ctx.newPage();
    await guest.goto(link);
    await expect(guest.getByRole('heading', { name: 'Create your account' })).toBeVisible();
    await expectNoA11yViolations(guest);
    await guest.getByLabel(/^First name/).fill('Robin');
    await guest.getByLabel(/^Last name/).fill('Newhire (Fictional)');
    await guest.getByLabel(/^Password/).fill('a-long-e2e-password-123');
    await guest.getByLabel(/^Confirm password/).fill('a-long-e2e-password-123');
    await guest.getByRole('button', { name: 'Create account and join' }).click();
    await expect(guest).toHaveURL((url) => url.pathname === schoolPath);
    // A new teacher has no assigned classes yet, so sees no students.
    await guest.getByRole('link', { name: 'Students' }).first().click();
    await expect(guest.getByText('No students assigned to you yet')).toBeVisible();
    await ctx.close();

    await page.goto(`${schoolPath}/staff`);
    await expect(page.getByText(invitee)).toBeVisible();
  });

  test('creates a student and opens the workspace', async ({ page }) => {
    await signIn(page, ADMIN);
    await page.goto(`${schoolPath}/students`);
    await expectNoA11yViolations(page);
    await page.getByRole('button', { name: 'Add student' }).first().click();
    const drawer = page.getByRole('dialog', { name: 'Add a student' });
    await drawer.getByLabel(/^First name/).fill('Eve');
    await drawer.getByLabel(/^Last name/).fill('Imaginary');
    await drawer.getByLabel(/^Student number/).fill('E2E-0001');
    await drawer.getByLabel('Grade').selectOption('4');
    await drawer.getByRole('button', { name: 'Add contact' }).click();
    await drawer.getByLabel('Contact 1 name').fill('Pat Imaginary');
    await drawer.getByLabel(/^Phone/).fill('555-0100');
    await drawer.getByRole('button', { name: 'Add student' }).click();

    await expect(page.getByRole('heading', { level: 1, name: /Eve Imaginary/ })).toBeVisible();
    await expect(page.getByText('E2E-0001').first()).toBeVisible();
    await expect(page.getByText('Pat Imaginary')).toBeVisible();
    await expectNoA11yViolations(page);

    // Duplicate student numbers are rejected by the API and shown on the field.
    await page.goto(`${schoolPath}/students?new=1`);
    const again = page.getByRole('dialog', { name: 'Add a student' });
    await again.getByLabel(/^First name/).fill('Eve');
    await again.getByLabel(/^Last name/).fill('Again');
    await again.getByLabel(/^Student number/).fill('E2E-0001');
    await again.getByRole('button', { name: 'Add student' }).click();
    await expect(again.getByText(/already/i).first()).toBeVisible();
  });

  test('audit log records the actions without values', async ({ page }) => {
    await signIn(page, ADMIN);
    await page.goto(`${schoolPath}/audit`);
    await expect(page.getByRole('cell', { name: 'student.created' }).first()).toBeVisible();
    await expect(page.getByRole('cell', { name: 'invitation.accepted' }).first()).toBeVisible();
    await expect(page.getByText('Pat Imaginary')).toHaveCount(0);
    await expectNoA11yViolations(page);
  });
});

test('a teacher sees only students in assigned classrooms', async ({ page }) => {
  await signIn(page, 'teacher@example.test');
  await page.getByRole('link', { name: 'Students' }).first().click();
  await expect(page.getByRole('button', { name: /Open Ada/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Open Ben/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Open Cleo/ })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Staff', exact: true })).toHaveCount(0);
  await expectNoA11yViolations(page);
});

test('a guardian sees only their linked child', async ({ page }) => {
  await signIn(page, 'guardian@example.test');
  await expect(page).toHaveURL(/\/home$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
  await expect(page.getByText(/Ada/).first()).toBeVisible();
  await expect(page.getByText(/Ben/)).toHaveCount(0);
  await expectNoA11yViolations(page);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'My children' }).click();
  await expect(page.getByRole('heading', { name: 'My children' })).toBeVisible();
  await expect(page.getByText(/Ada/).first()).toBeVisible();
  await expect(page.getByText(/Ben/)).toHaveCount(0);
  await expectNoA11yViolations(page);
});

test('wrong password shows an error and stays on sign-in', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill(ADMIN);
  await page.getByLabel(/^Password/).fill(`${password()}-wrong`);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Sign-in failed')).toBeVisible();
  await expectNoA11yViolations(page);
});

test('super admin can open the platform console', async ({ page }) => {
  await signIn(page, 'super.admin@example.test');
  await page.goto('/platform');
  await expect(page.getByRole('heading', { name: 'Schools' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Open Maple Grove/ })).toBeVisible();
  await expectNoA11yViolations(page);
});
