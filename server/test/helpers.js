import request from 'supertest';
import { createApp } from '../src/app.js';
import { User } from '../src/modules/users/user.model.js';
import { School } from '../src/modules/schools/school.model.js';
import { SchoolMembership } from '../src/modules/memberships/membership.model.js';
import { hashPassword } from '../src/modules/auth/password.service.js';
import { outbox } from '../src/services/mailer.js';

export const PASSWORD = 'correct-horse-battery-1';
export const MOBILE = { 'X-Client': 'android' };
let counter = 0;

export function makeApp(options = {}) {
  return createApp({ authPerMinute: 10_000, generalPerMinute: 10_000, ...options });
}

export async function createUser(overrides = {}) {
  counter += 1;
  return User.create({
    email: `user${counter}@example.test`,
    passwordHash: await hashPassword(PASSWORD),
    name: { first: 'Test', last: `User${counter}` },
    emailVerifiedAt: new Date(),
    ...overrides,
  });
}

export async function createSchool(overrides = {}) {
  counter += 1;
  return School.create({
    name: `Fictional School ${counter}`,
    slug: `fictional-${counter}`,
    timezone: 'America/Chicago',
    status: 'active',
    ...overrides,
  });
}

export async function addMember(school, user, roles, extra = {}) {
  return SchoolMembership.create({ schoolId: school._id, userId: user._id, roles, ...extra });
}

/** Sign in as a mobile client (refresh token returned in the body). */
export async function login(app, user, headers = MOBILE) {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .set(headers)
    .send({ email: user.email, password: PASSWORD });
  if (res.status !== 200) throw new Error(`login failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data;
}

/** Return the token from the most recent email link matching `pattern` (e.g. /reset-password\?token=/). */
export function tokenFromOutbox(pattern) {
  for (let i = outbox.length - 1; i >= 0; i -= 1) {
    // eslint-disable-next-line security/detect-non-literal-regexp -- test-only, patterns are literals in tests
    const m = outbox[i].text.match(new RegExp(`${pattern.source}([A-Za-z0-9_-]+)`));
    if (m) return m[1];
  }
  throw new Error(`no email matching ${pattern}`);
}

export const bearer = (token) => ({ Authorization: `Bearer ${token}` });
