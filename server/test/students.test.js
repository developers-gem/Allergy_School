import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { MOBILE, addMember, bearer, createSchool, createUser, login, makeApp } from './helpers.js';
import { AuditLog } from '../src/modules/audit/audit-log.model.js';
import { Student } from '../src/modules/students/student.model.js';
import { outbox } from '../src/services/mailer.js';

const app = makeApp();
const api = () => request(app);

async function setup() {
  const school = await createSchool();
  const admin = await createUser();
  await addMember(school, admin, ['school_admin']);
  const token = (await login(app, admin)).accessToken;
  const base = `/api/v1/schools/${school.id}`;
  const post = (path, body) => api().post(`${base}${path}`).set(bearer(token)).send(body);
  return { school, admin, token, base, post };
}

const student = (n, extra = {}) => ({
  studentNumber: `S-${n}`,
  firstName: `First${n}`,
  lastName: `Last${n}`,
  ...extra,
});

describe('school structure', () => {
  it('creates, lists, renames and deletes classrooms, groups and departments', async () => {
    const { base, token, post } = await setup();
    const room = (await post('/classrooms', { name: 'Room 1', grade: '3', academicYear: '2026-2027' })).body
      .data;
    expect(room).toMatchObject({ name: 'Room 1', grade: '3' });
    expect((await post('/classrooms', { name: 'room 1', academicYear: '2026-2027' })).body.error.code).toBe(
      'DUPLICATE_NAME',
    );
    expect((await post('/groups', { name: 'Chess', kind: 'club' })).status).toBe(201);
    expect((await post('/departments', { name: 'Nursing' })).status).toBe(201);
    const list = await api().get(`${base}/classrooms`).set(bearer(token));
    expect(list.body.data).toHaveLength(1);
    const renamed = await api()
      .patch(`${base}/classrooms/${room.id}`)
      .set(bearer(token))
      .send({ name: 'Room 1A' });
    expect(renamed.body.data.name).toBe('Room 1A');
    expect((await api().delete(`${base}/classrooms/${room.id}`).set(bearer(token))).status).toBe(204);
    expect(
      await AuditLog.countDocuments({
        action: { $in: ['classroom.created', 'classroom.updated', 'classroom.deleted'] },
      }),
    ).toBe(3);
  });

  it('refuses to delete a classroom still in use, and rejects another school’s ids', async () => {
    const a = await setup();
    const b = await setup();
    const room = (await a.post('/classrooms', { name: 'Room 2' })).body.data;
    await a.post('/students', student(1, { classroomId: room.id }));
    const del = await api().delete(`${a.base}/classrooms/${room.id}`).set(bearer(a.token));
    expect(del.status).toBe(409);
    expect(del.body.error.code).toBe('IN_USE');
    const foreignRoom = (await b.post('/classrooms', { name: 'Elsewhere' })).body.data;
    expect((await a.post('/students', student(2, { classroomId: foreignRoom.id }))).status).toBe(422);
    expect(
      (await api().patch(`${a.base}/classrooms/${foreignRoom.id}`).set(bearer(a.token)).send({ name: 'x' }))
        .status,
    ).toBe(404);
  });

  it('only school.manage can change structure', async () => {
    const { school, base } = await setup();
    const nurse = await createUser();
    await addMember(school, nurse, ['nurse']);
    const t = (await login(app, nurse)).accessToken;
    expect((await api().get(`${base}/classrooms`).set(bearer(t))).status).toBe(200);
    expect((await api().post(`${base}/classrooms`).set(bearer(t)).send({ name: 'x' })).status).toBe(403);
  });
});

describe('students', () => {
  it('creates, reads, updates and archives a student, auditing field names only', async () => {
    const { base, token, post } = await setup();
    const created = await post(
      '/students',
      student(1, {
        dateOfBirth: '2016-04-30',
        notes: 'Private staff note',
        emergencyContacts: [{ name: 'Contact', phone: '555-0101' }],
      }),
    );
    expect(created.status).toBe(201);
    const id = created.body.data.id;
    expect(created.body.data).not.toHaveProperty('pseudonymRef');
    expect(created.body.data.notes).toBe('Private staff note');
    const got = await api().get(`${base}/students/${id}`).set(bearer(token));
    expect(got.body.data).toMatchObject({
      studentNumber: 'S-1',
      dateOfBirth: '2016-04-30',
      access: { scope: 'all', canEdit: true },
    });
    const upd = await api()
      .patch(`${base}/students/${id}`)
      .set(bearer(token))
      .send({ preferredName: 'Firsty', grade: '4' });
    expect(upd.body.data).toMatchObject({ preferredName: 'Firsty', grade: '4' });
    const entry = await AuditLog.findOne({ action: 'student.updated' }).lean();
    expect(entry.changes.sort()).toEqual(['grade', 'preferredName']);
    expect(JSON.stringify(entry)).not.toContain('Firsty');
    expect((await api().delete(`${base}/students/${id}`).set(bearer(token))).status).toBe(204);
    expect((await api().get(`${base}/students/${id}`).set(bearer(token))).status).toBe(404);
    expect(
      await Student.countDocuments({
        schoolId: (await Student.findOne({ _id: id }).setOptions({ crossTenant: true, withDeleted: true }))
          .schoolId,
      }).setOptions({ withDeleted: true }),
    ).toBe(1);
  });

  it('validates input: duplicate numbers, impossible dates, unknown fields', async () => {
    const { post } = await setup();
    await post('/students', student(1));
    expect((await post('/students', student(1))).body.error.code).toBe('STUDENT_NUMBER_TAKEN');
    expect((await post('/students', student(2, { dateOfBirth: '2016-02-30' }))).status).toBe(422);
    expect((await post('/students', student(3, { allergies: ['peanut'] }))).status).toBe(422);
  });

  it('searches, filters and paginates', async () => {
    const { base, token, post } = await setup();
    const room = (await post('/classrooms', { name: 'R' })).body.data;
    for (let i = 1; i <= 5; i += 1)
      await post(
        '/students',
        student(i, { classroomId: i <= 2 ? room.id : null, grade: i <= 2 ? '2' : '4' }),
      );
    const page = await api().get(`${base}/students?limit=2&page=2`).set(bearer(token));
    expect(page.body.meta).toMatchObject({ total: 5, pages: 3, page: 2 });
    expect(
      (await api().get(`${base}/students?q=last3`).set(bearer(token))).body.data.map((s) => s.studentNumber),
    ).toEqual(['S-3']);
    expect(
      (await api().get(`${base}/students?classroomId=${room.id}`).set(bearer(token))).body.data,
    ).toHaveLength(2);
    const byRoom = (await api().get(`${base}/students?classroomId=${room.id}`).set(bearer(token))).body
      .data[0];
    expect(byRoom.classroomName).toBe('R');
    expect((await api().get(`${base}/students?grade=4`).set(bearer(token))).body.data).toHaveLength(3);
    expect((await api().get(`${base}/students?q=.*`).set(bearer(token))).body.data).toHaveLength(0);
  });

  it('teachers see only students in their assigned classrooms and groups, without notes, and cannot edit', async () => {
    const { school, base, token, post } = await setup();
    const roomA = (await post('/classrooms', { name: 'A' })).body.data;
    const roomB = (await post('/classrooms', { name: 'B' })).body.data;
    const club = (await post('/groups', { name: 'Club' })).body.data;
    const inA = (await post('/students', student(1, { classroomId: roomA.id, notes: 'secret' }))).body.data;
    const inB = (await post('/students', student(2, { classroomId: roomB.id }))).body.data;
    const inClub = (await post('/students', student(3, { classroomId: roomB.id, groupIds: [club.id] }))).body
      .data;
    const teacher = await createUser();
    const tm = await addMember(school, teacher, ['teacher']);
    const t = (await login(app, teacher)).accessToken;
    expect((await api().get(`${base}/students`).set(bearer(t))).body.data).toHaveLength(0);
    await api()
      .patch(`${base}/members/${tm.id}`)
      .set(bearer(token))
      .send({ assignedClassroomIds: [roomA.id], assignedGroupIds: [club.id] });
    const list = await api().get(`${base}/students`).set(bearer(t));
    expect(list.body.data.map((s) => s.id).sort()).toEqual([inA.id, inClub.id].sort());
    expect(list.body.meta.scope).toBe('assigned');
    const one = await api().get(`${base}/students/${inA.id}`).set(bearer(t));
    expect(one.body.data).not.toHaveProperty('notes');
    expect(one.body.data.access).toMatchObject({ scope: 'assigned', canEdit: false });
    expect((await api().get(`${base}/students/${inB.id}`).set(bearer(t))).status).toBe(404);
    expect((await api().get(`${base}/students/${inB.id}/guardians`).set(bearer(t))).status).toBe(404);
    expect((await api().patch(`${base}/students/${inA.id}`).set(bearer(t)).send({ grade: '1' })).status).toBe(
      403,
    );
    expect((await api().post(`${base}/students`).set(bearer(t)).send(student(9))).status).toBe(403);
  });

  it('cafeteria staff and guardians cannot list students; other schools get 404', async () => {
    const a = await setup();
    const b = await setup();
    const s = (await a.post('/students', student(1))).body.data;
    for (const role of ['cafeteria', 'guardian']) {
      const u = await createUser();
      await addMember(a.school, u, [role]);
      const t = (await login(app, u)).accessToken;
      expect((await api().get(`${a.base}/students`).set(bearer(t))).status).toBe(403);
    }
    expect((await api().get(`${a.base}/students/${s.id}`).set(bearer(b.token))).status).toBe(404);
    expect((await api().get(`${b.base}/students/${s.id}`).set(bearer(b.token))).status).toBe(404);
  });

  it('rejects assigning a member to another school’s classroom', async () => {
    const a = await setup();
    const b = await setup();
    const foreign = (await b.post('/classrooms', { name: 'X' })).body.data;
    const u = await createUser();
    const m = await addMember(a.school, u, ['teacher']);
    const res = await api()
      .patch(`${a.base}/members/${m.id}`)
      .set(bearer(a.token))
      .send({ assignedClassroomIds: [foreign.id] });
    expect(res.status).toBe(422);
  });
});

describe('guardian links and family invitations', () => {
  it('links an existing family member, keeps one primary, unlinks, and exposes /me/children', async () => {
    const { school, base, token, post } = await setup();
    const s = (await post('/students', student(1))).body.data;
    const parent = await createUser();
    const pm = await addMember(school, parent, ['guardian']);
    const other = await createUser();
    const om = await addMember(school, other, ['guardian']);
    const teacherUser = await createUser();
    const tmem = await addMember(school, teacherUser, ['teacher']);
    expect((await post(`/students/${s.id}/guardians`, { membershipId: tmem.id })).status).toBe(422);
    const link = (await post(`/students/${s.id}/guardians`, { membershipId: pm.id, isPrimary: true })).body
      .data;
    expect((await post(`/students/${s.id}/guardians`, { membershipId: pm.id })).body.error.code).toBe(
      'ALREADY_LINKED',
    );
    await post(`/students/${s.id}/guardians`, {
      membershipId: om.id,
      isPrimary: true,
      relationship: 'grandparent',
    });
    const list = (await api().get(`${base}/students/${s.id}/guardians`).set(bearer(token))).body.data;
    expect(list.filter((l) => l.isPrimary)).toHaveLength(1);
    expect(list[0].userId).toBe(String(other._id));
    const pt = (await login(app, parent)).accessToken;
    const kids = (await api().get('/api/v1/me/children').set(bearer(pt))).body.data;
    expect(kids).toHaveLength(1);
    expect(kids[0]).toMatchObject({ schoolId: school.id, student: { id: s.id } });
    expect(kids[0].student).not.toHaveProperty('notes');
    expect((await api().get(`${base}/members/${pm.id}/students`).set(bearer(token))).body.data).toHaveLength(
      1,
    );
    expect(
      (await api().delete(`${base}/students/${s.id}/guardians/${link.id}`).set(bearer(token))).status,
    ).toBe(204);
    expect((await api().get('/api/v1/me/children').set(bearer(pt))).body.data).toHaveLength(0);
    expect(await AuditLog.countDocuments({ action: { $in: ['guardian.linked', 'guardian.unlinked'] } })).toBe(
      3,
    );
  });

  it('a guardian invitation links the chosen students on acceptance', async () => {
    const { school, post } = await setup();
    const s1 = (await post('/students', student(1))).body.data;
    const s2 = (await post('/students', student(2))).body.data;
    const bad = await post('/invitations', {
      email: 'staff@example.test',
      roles: ['teacher'],
      studentLinks: [{ studentId: s1.id }],
    });
    expect(bad.status).toBe(422);
    const dup = await post('/invitations', {
      email: 'p@example.test',
      roles: ['guardian'],
      studentLinks: [{ studentId: s1.id }, { studentId: s1.id }],
    });
    expect(dup.status).toBe(422);
    const inv = await post('/invitations', {
      email: 'family@example.test',
      roles: ['guardian'],
      studentLinks: [
        { studentId: s1.id, relationship: 'parent' },
        { studentId: s2.id, relationship: 'guardian' },
      ],
    });
    expect(inv.status).toBe(201);
    expect(inv.body.data.studentLinks).toHaveLength(2);
    const raw = outbox.at(-1).text.match(/\/invite\/([A-Za-z0-9_-]+)/)[1];
    const preview = (await api().get(`/api/v1/invitations/${raw}`)).body.data;
    expect(preview.linkedStudentCount).toBe(2);
    expect(JSON.stringify(preview)).not.toContain('First1');
    const accepted = await api()
      .post(`/api/v1/invitations/${raw}/accept`)
      .set(MOBILE)
      .send({ firstName: 'Fam', lastName: 'Ily', password: 'family-password-1' });
    expect(accepted.status).toBeLessThan(300);
    const kids = (await api().get('/api/v1/me/children').set(bearer(accepted.body.data.accessToken))).body
      .data;
    expect(kids.map((k) => k.student.id).sort()).toEqual([s1.id, s2.id].sort());
    expect(kids.every((k) => k.schoolId === school.id)).toBe(true);
  });

  it('linking students to an invitation requires student.write', async () => {
    const { school, base, post } = await setup();
    const s1 = (await post('/students', student(1))).body.data;
    const hr = await createUser();
    await addMember(school, hr, ['teacher'], {
      permissionOverrides: { grant: ['member.manage', 'member.read'], deny: [] },
    });
    const t = (await login(app, hr)).accessToken;
    const res = await api()
      .post(`${base}/invitations`)
      .set(bearer(t))
      .send({ email: 'f@example.test', roles: ['guardian'], studentLinks: [{ studentId: s1.id }] });
    expect(res.status).toBe(403);
  });
});

describe('member list kinds', () => {
  it('separates staff from family members', async () => {
    const { school, base, token } = await setup();
    await addMember(school, await createUser(), ['teacher']);
    await addMember(school, await createUser(), ['guardian']);
    const staff = (await api().get(`${base}/members?kind=staff`).set(bearer(token))).body.data;
    const family = (await api().get(`${base}/members?kind=family`).set(bearer(token))).body.data;
    expect(staff.every((m) => !m.roles.includes('guardian'))).toBe(true);
    expect(staff).toHaveLength(2);
    expect(family.map((m) => m.roles)).toEqual([['guardian']]);
  });
});
