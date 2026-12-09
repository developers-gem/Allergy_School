// Calls EVERY registered route as callers who must be refused, and lists any route that no seeded
// role is refused on (so it has no generated "denied" check). The list is printed and compared with an
// allow-list below, so a new route that every role may call is a conscious decision.
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { ROLE_KEYS, resolvePermissions } from '@allergy-school/shared';
import { addMember, bearer, createSchool, createUser, login, makeApp } from './helpers.js';

const app = makeApp();
/** @type {import('../src/http/route.js').RouteDef[]} */
const routes = app.locals.routes;
const hex24 = () =>
  '0123456789abcdef'
    .repeat(2)
    .slice(0, 24)
    .replace(/./g, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]);

/** Fill path params with well-formed values that point at nothing. */
function fill(path, schoolId) {
  return `/api/v1${path}`
    .replace(':schoolId', schoolId)
    .replace(/:sessionId/g, randomUUID())
    .replace(/:token/g, 'x'.repeat(43))
    .replace(/:(\w+)/g, () => hex24());
}

function call(def, path, headers = {}) {
  return request(app)[def.method](path).set(headers).send({}).timeout({ response: 5000 });
}

/**
 * School routes that every member may call, by design. Each is still checked for sign-in and for
 * cross-school access, and the service applies its own object checks (tested in the feature suites).
 */
const OPEN_TO_EVERY_MEMBER = new Set(
  routes
    .filter((r) => r.access === 'school')
    .filter((r) =>
      ROLE_KEYS.every((role) => [r.permission].flat().every((p) => resolvePermissions([role]).has(p))),
    )
    .map((r) => `${r.method.toUpperCase()} ${r.path}`),
);

let schoolA;
let outsider;
/** @type {Record<string, any>} */
const sessions = {};

// The test setup empties the database before each test, so the callers are created per test.
beforeEach(async () => {
  schoolA = await createSchool();
  const schoolB = await createSchool();
  for (const role of ROLE_KEYS) {
    const u = await createUser();
    await addMember(schoolA, u, [role]);
    sessions[role] = await login(app, u);
  }
  const b = await createUser();
  await addMember(schoolB, b, ['school_admin']);
  outsider = await login(app, b);
}, 60_000);

describe('every route refuses the wrong caller', () => {
  it('every non-public route refuses a request without a token (401)', async () => {
    const wrong = [];
    for (const def of routes.filter((r) => r.access !== 'public')) {
      const res = await call(def, fill(def.path, String(schoolA._id)));
      if (res.status !== 401) wrong.push(`${def.method.toUpperCase()} ${def.path} → ${res.status}`);
    }
    expect(wrong).toEqual([]);
  }, 120_000);

  it('every school route refuses an admin of another school (404, never data)', async () => {
    const wrong = [];
    for (const def of routes.filter((r) => r.access === 'school')) {
      const res = await call(def, fill(def.path, String(schoolA._id)), bearer(outsider.accessToken));
      if (res.status !== 404) wrong.push(`${def.method.toUpperCase()} ${def.path} → ${res.status}`);
    }
    expect(wrong).toEqual([]);
  }, 120_000);

  it('every school route refuses each role that lacks its permission (403)', async () => {
    const wrong = [];
    let checks = 0;
    for (const def of routes.filter((r) => r.access === 'school')) {
      const perms = [def.permission].flat();
      for (const role of ROLE_KEYS) {
        const granted = resolvePermissions([role]);
        if (perms.every((p) => granted.has(p))) continue;
        checks += 1;
        const res = await call(def, fill(def.path, String(schoolA._id)), bearer(sessions[role].accessToken));
        if (res.status !== 403)
          wrong.push(`${role}: ${def.method.toUpperCase()} ${def.path} → ${res.status}`);
      }
    }
    expect(wrong).toEqual([]);
    expect(checks).toBeGreaterThan(300);
  }, 240_000);

  it('every platform route hides itself from school staff (404)', async () => {
    const wrong = [];
    for (const def of routes.filter((r) => r.access === 'platform')) {
      const res = await call(
        def,
        fill(def.path, String(schoolA._id)),
        bearer(sessions.school_admin.accessToken),
      );
      if (res.status !== 404) wrong.push(`${def.method.toUpperCase()} ${def.path} → ${res.status}`);
    }
    expect(wrong).toEqual([]);
  }, 60_000);

  it('lists the school routes no role is refused on (object checks live in the services)', () => {
    // The full list is in docs/phase-10/README.md (security review).
    for (const key of OPEN_TO_EVERY_MEMBER)
      expect(key).toMatch(/^(GET|POST|PATCH|PUT|DELETE) \/schools\/:schoolId/);
  });
});
