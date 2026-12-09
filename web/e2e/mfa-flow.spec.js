import { createHmac } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { expectNoA11yViolations, password, signIn } from './helpers.js';

// RFC 6238 code for a base32 secret, `offset` 30-second steps from now (the authenticator app's job).
function totp(secret, offset = 0) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of secret.replace(/\s/g, '')) bits += alphabet.indexOf(ch).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + offset));
  const mac = createHmac('sha1', key).update(msg).digest();
  const o = mac[mac.length - 1] & 0xf;
  return String((mac.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

// The cafeteria account turns two-step sign-in on and back off within this one test.
// Playwright runs with one worker, so no other test signs in as it meanwhile.
test('two-step sign-in: set up, sign in with a code, then turn off', async ({ page }) => {
  const email = 'cafeteria@example.test';
  await signIn(page, email);
  await page.goto('/account');
  const panel = page.locator('section', { has: page.getByRole('heading', { name: 'Two-step sign-in' }) });
  await panel.getByLabel(/Your password/).fill(password());
  await panel.getByRole('button', { name: 'Set up two-step sign-in' }).click();
  await expect(panel.getByRole('img', { name: /QR code/ })).toBeVisible();
  const secret = (await panel.getByTestId('mfa-secret').textContent()) ?? '';
  await panel.getByLabel(/^Code/).fill(totp(secret));
  await panel.getByRole('button', { name: 'Turn on' }).click();
  await expect(panel.getByTestId('recovery-codes').locator('li')).toHaveCount(10);
  await expectNoA11yViolations(page);
  await panel.getByRole('button', { name: 'I have saved these codes' }).click();

  // Sign out and back in: the password alone is not enough.
  await page.context().clearCookies();
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel(/^Password/).fill(password());
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Two-step sign-in' })).toBeVisible();
  await expectNoA11yViolations(page);
  await page.getByLabel(/^Code/).fill('000000');
  await page.getByRole('button', { name: 'Verify and sign in' }).click();
  await expect(page.getByRole('alert')).toContainText('The code is not correct');
  // The enabling code is spent; the next step's code is accepted (one step of drift is allowed).
  await page.getByLabel(/^Code/).fill(totp(secret, 1));
  await page.getByRole('button', { name: 'Verify and sign in' }).click();
  await expect(page).not.toHaveURL(/\/login/);

  await page.goto('/account');
  await panel.getByRole('button', { name: 'Turn off' }).click();
  await panel.getByLabel(/Your password/).fill(password());
  await panel.getByLabel(/Current code/).fill(totp(secret));
  await panel.getByRole('button', { name: 'Turn off two-step sign-in' }).click();
  await expect(panel.getByRole('button', { name: 'Set up two-step sign-in' })).toBeVisible();
});
