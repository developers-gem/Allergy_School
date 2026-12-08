import request from 'supertest';
import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { PERMISSION_KEYS } from '@allergy-school/shared';
import { addMember, bearer, createSchool, createUser, login, makeApp } from './helpers.js';
import { SchoolMembership } from '../src/modules/memberships/membership.model.js';
import { AuditLog, AuditImmutableError } from '../src/modules/audit/audit-log.model.js';
import { TenantScopeError } from '../src/db/plugins/tenant-scoped.js';

const app = makeApp();
const api = () => request(app);

async function schoolWithAdmin() {
  const school = await createSchool();
  const admin = await createUser();
  const membership = await addMember(school, admin, ['school_admin']);
  const session = await login(app, admin);
  return { school, admin, membership, token: session.accessToken };
}

describe('tenant isolation', () => {
  it('returns 404 (not 403) for a school the user does not belong to', async () => {
    const a = await schoolWithAdmin();
    const b = await schoolWithAdmin();
    for (const path of ['', '/members', '/invitations', '/roles', '/audit-logs']) {
      const res = await api().get(`/api/v1/schools/${b.school.id}${path}`).set(bearer(a.token));
      expect(res.status, path).toBe(404);
    }
  });

  it('cannot reach another school’s member through its own school id', async () => {
    const a = await schoolWithAdmin();
    const b = await schoolWithAdmin();
    const res = await api()
      .get(`/api/v1/schools/${a.school.id}/members/${b.membership.id}`)
      .set(bearer(a.token));
    expect(res.status).toBe(404);
    const patch = await api()
      .patch(`/api/v1/schools/${a.school.id}/members/${b.membership.id}`)
      .set(bearer(a.token))
      .send({ title: 'Hijacked' });
    expect(patch.status).toBe(404);
    expect(
      (await SchoolMembership.findOne({ schoolId: b.school._id, _id: b.membership._id })).title,
    ).not.toBe('Hijacked');
  });

  it('rejects operator-shaped query strings', async () => {
    const a = await schoolWithAdmin();
    const res = await api()
      .get(`/api/v1/schools/${a.school.id}/members?status[$ne]=deactivated`)
      .set(bearer(a.token));
    expect(res.status).toBe(422);
  });

  it('member lists contain only the requested school', async () => {
    const a = await schoolWithAdmin();
    await schoolWithAdmin();
    const res = await api().get(`/api/v1/schools/${a.school.id}/members`).set(bearer(a.token));
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.meta).toBeDefined();
  });

  it('deactivated memberships lose access', async () => {
    const a = await schoolWithAdmin();
    await SchoolMembership.updateOne(
      { schoolId: a.school._id, _id: a.membership._id },
      { $set: { status: 'deactivated' } },
    );
    expect((await api().get(`/api/v1/schools/${a.school.id}`).set(bearer(a.token))).status).toBe(404);
  });

  it('suspended schools are refused', async () => {
    const a = await schoolWithAdmin();
    a.school.status = 'suspended';
    await a.school.save();
    expect((await api().get(`/api/v1/schools/${a.school.id}`).set(bearer(a.token))).status).toBe(403);
  });

  it('the tenant plugin throws on unscoped queries and aggregates', async () => {
    await expect(SchoolMembership.find({})).rejects.toBeInstanceOf(TenantScopeError);
    await expect(SchoolMembership.countDocuments({ status: 'active' })).rejects.toBeInstanceOf(
      TenantScopeError,
    );
    await expect(SchoolMembership.updateMany({}, { $set: { title: 'x' } })).rejects.toBeInstanceOf(
      TenantScopeError,
    );
    await expect(SchoolMembership.aggregate([{ $match: { status: 'active' } }])).rejects.toBeInstanceOf(
      TenantScopeError,
    );
    await expect(SchoolMembership.find({ schoolId: new mongoose.Types.ObjectId() })).resolves.toEqual([]);
    await expect(SchoolMembership.find({}).setOptions({ crossTenant: true })).resolves.toEqual([]);
  });
});

describe('permissions', () => {
  it('forbids a teacher from managing members or reading audit logs', async () => {
    const a = await schoolWithAdmin();
    const teacher = await createUser();
    await addMember(a.school, teacher, ['teacher']);
    const t = await login(app, teacher);
    expect((await api().get(`/api/v1/schools/${a.school.id}`).set(bearer(t.accessToken))).status).toBe(200);
    const res = await api()
      .patch(`/api/v1/schools/${a.school.id}/members/${a.membership.id}`)
      .set(bearer(t.accessToken))
      .send({ title: 'x' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    expect(
      (await api().get(`/api/v1/schools/${a.school.id}/audit-logs`).set(bearer(t.accessToken))).status,
    ).toBe(403);
    expect(
      (
        await api()
          .post(`/api/v1/schools/${a.school.id}/invitations`)
          .set(bearer(t.accessToken))
          .send({ email: 'x@example.test', roles: ['teacher'] })
      ).status,
    ).toBe(403);
  });

  it('a permission deny override removes access; a grant adds it', async () => {
    const a = await schoolWithAdmin();
    const teacher = await createUser();
    const tm = await addMember(a.school, teacher, ['teacher']);
    const t = await login(app, teacher);
    expect(
      (await api().get(`/api/v1/schools/${a.school.id}/audit-logs`).set(bearer(t.accessToken))).status,
    ).toBe(403);
    const grant = await api()
      .patch(`/api/v1/schools/${a.school.id}/members/${tm.id}`)
      .set(bearer(a.token))
      .send({ permissionOverrides: { grant: ['audit.read'], deny: ['school.read'] } });
    expect(grant.status).toBe(200);
    expect(
      (await api().get(`/api/v1/schools/${a.school.id}/audit-logs`).set(bearer(t.accessToken))).status,
    ).toBe(200);
    expect((await api().get(`/api/v1/schools/${a.school.id}`).set(bearer(t.accessToken))).status).toBe(403);
  });

  it('/me/memberships returns resolved permissions for each school', async () => {
    const a = await schoolWithAdmin();
    const res = await api().get('/api/v1/me/memberships').set(bearer(a.token));
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(JSON.stringify(res.body.data[0])).toContain('member.manage');
  });
});

describe('member management rules', () => {
  it('prevents removing your own admin role and removing the last admin', async () => {
    const a = await schoolWithAdmin();
    const self = await api()
      .patch(`/api/v1/schools/${a.school.id}/members/${a.membership.id}`)
      .set(bearer(a.token))
      .send({ roles: ['nurse'] });
    expect(self.status).toBe(409);
    expect(self.body.error.code).toBe('SELF_DEMOTION');
    const deact = await api()
      .post(`/api/v1/schools/${a.school.id}/members/${a.membership.id}/deactivate`)
      .set(bearer(a.token));
    expect(deact.body.error.code).toBe('SELF_DEACTIVATION');
  });

  it('LAST_ADMIN protects the final active administrator', async () => {
    const a = await schoolWithAdmin();
    const other = await createUser();
    const om = await addMember(a.school, other, ['school_admin']);
    const o = await login(app, other);
    // other removes a's admin role: allowed, another admin (other) remains.
    expect(
      (
        await api()
          .patch(`/api/v1/schools/${a.school.id}/members/${a.membership.id}`)
          .set(bearer(o.accessToken))
          .send({ roles: ['nurse'] })
      ).status,
    ).toBe(200);
    // Now a (no longer admin) cannot manage; restore a as admin via other, then deactivate other's admin elsewhere.
    await SchoolMembership.updateOne(
      { schoolId: a.school._id, _id: a.membership._id },
      { $set: { roles: ['nurse', 'teacher'] } },
    );
    const { assertAdminRemains } = await import('../src/modules/roles/roles.service.js');
    await expect(assertAdminRemains(a.school._id, om._id)).rejects.toMatchObject({ code: 'LAST_ADMIN' });
  });

  it('rejects combining guardian with staff roles and unknown roles', async () => {
    const a = await schoolWithAdmin();
    const user = await createUser();
    const m = await addMember(a.school, user, ['teacher']);
    const mixed = await api()
      .patch(`/api/v1/schools/${a.school.id}/members/${m.id}`)
      .set(bearer(a.token))
      .send({ roles: ['guardian', 'teacher'] });
    expect(mixed.status).toBeGreaterThanOrEqual(400);
    const unknown = await api()
      .patch(`/api/v1/schools/${a.school.id}/members/${m.id}`)
      .set(bearer(a.token))
      .send({ roles: ['wizard'] });
    expect(unknown.status).toBeGreaterThanOrEqual(400);
  });

  it('records audit entries for member changes, and the audit log is append-only', async () => {
    const a = await schoolWithAdmin();
    const user = await createUser();
    const m = await addMember(a.school, user, ['teacher']);
    await api()
      .patch(`/api/v1/schools/${a.school.id}/members/${m.id}`)
      .set(bearer(a.token))
      .send({ title: 'Grade 3 teacher' });
    await api().post(`/api/v1/schools/${a.school.id}/members/${m.id}/deactivate`).set(bearer(a.token));
    const res = await api().get(`/api/v1/schools/${a.school.id}/audit-logs`).set(bearer(a.token));
    expect(res.body.data.map((e) => e.action)).toEqual(
      expect.arrayContaining(['member.updated', 'member.deactivated']),
    );
    const entry = await AuditLog.findOne({ action: 'member.updated' });
    await expect(AuditLog.updateOne({ _id: entry._id }, { $set: { action: 'x' } })).rejects.toBeInstanceOf(
      AuditImmutableError,
    );
    await expect(AuditLog.deleteOne({ _id: entry._id })).rejects.toBeInstanceOf(AuditImmutableError);
    entry.set('action', 'tampered');
    await expect(entry.save()).rejects.toBeInstanceOf(AuditImmutableError);
  });
});

describe('route registry', () => {
  const routes = app.locals.routes;
  it('every school route is under /schools/:schoolId and declares known permissions', () => {
    const school = routes.filter((r) => r.path.startsWith('/schools/'));
    expect(school.length).toBeGreaterThan(10);
    for (const r of school) {
      expect(r.access, r.path).toBe('school');
      for (const p of [r.permission].flat()) expect(PERMISSION_KEYS, `${r.method} ${r.path}`).toContain(p);
    }
  });
  it('every platform route requires platform access and every non-public route is authenticated', () => {
    for (const r of routes.filter((x) => x.path.startsWith('/platform'))) expect(r.access).toBe('platform');
    const publicPaths = routes.filter((r) => r.access === 'public').map((r) => `${r.method} ${r.path}`);
    for (const p of publicPaths) expect(p).toMatch(/ \/(auth|invitations)\//);
  });
  it('the DSL refuses an unprotected school route', async () => {
    const { createModuleRouter } = await import('../src/http/route.js');
    const { route } = createModuleRouter([]);
    expect(() =>
      route({ method: 'get', path: '/schools/:schoolId/x', access: 'school', handler: async () => ({}) }),
    ).toThrow();
    expect(() =>
      route({ method: 'get', path: '/schools/:schoolId/x', access: 'user', handler: async () => ({}) }),
    ).toThrow();
    expect(() =>
      route({
        method: 'get',
        path: '/schools/:schoolId/x',
        access: 'school',
        permission: 'made.up',
        handler: async () => ({}),
      }),
    ).toThrow();
  });
  it('serves an OpenAPI 3.1 document covering every route', async () => {
    const res = await api().get('/api/v1/openapi.json');
    expect(res.body.openapi).toMatch(/^3\.1/);
    const ops = Object.values(res.body.paths).reduce((n, item) => n + Object.keys(item).length, 0);
    expect(ops).toBe(routes.length);
  });
});
