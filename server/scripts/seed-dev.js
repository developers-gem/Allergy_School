// DEVELOPMENT ONLY. Seeds one clearly fictional school with one account per role.
// Usage: SEED_PASSWORD='<at least 12 chars>' npm run seed:dev
// Refuses to run in production. Re-running is safe (existing records are reused).
import './lib/refuse-production.js';
import { PASSWORD_MIN_LENGTH, ROLE_KEYS } from '@allergy-school/shared';
import { env } from '../src/config/env.js';
import { connectDatabase, disconnectDatabase } from '../src/db/connection.js';
import { syncPermissionCatalog } from '../src/modules/roles/permission.model.js';
import { User } from '../src/modules/users/user.model.js';
import { School } from '../src/modules/schools/school.model.js';
import { SchoolSubscription } from '../src/modules/schools/subscription.model.js';
import { SchoolMembership } from '../src/modules/memberships/membership.model.js';
import { hashPassword } from '../src/modules/auth/password.service.js';
import { Classroom, Department, StudentGroup } from '../src/modules/structure/structure.models.js';
import { Student } from '../src/modules/students/student.model.js';
import { StudentGuardian } from '../src/modules/students/student-guardian.model.js';
import { allergyRecordInputSchema, planApprovalSchema, planDraftInputSchema } from '@allergy-school/shared';
import { AllergyRecord } from '../src/modules/allergies/allergy-record.model.js';
import { MenuItem } from '../src/modules/cafeteria/cafeteria.models.js';
import { EmergencyPlan } from '../src/modules/emergency-plans/plan.model.js';
import { createAllergy, verifyAllergy } from '../src/modules/allergies/allergies.service.js';
import {
  addDays,
  approveVersion,
  createDraft,
  localDate,
  submitVersion,
} from '../src/modules/emergency-plans/plans.service.js';

const e = env();
if (!e.SEED_PASSWORD || e.SEED_PASSWORD.length < PASSWORD_MIN_LENGTH) {
  console.error(
    `Set SEED_PASSWORD (at least ${PASSWORD_MIN_LENGTH} characters) to seed development accounts.`,
  );
  process.exit(1);
}

const DOMAIN = 'example.test'; // RFC 2606 reserved domain: these addresses can never receive mail.
const people = [
  { key: 'super_admin', first: 'Avery', last: 'Platform (Fictional)' },
  { key: 'school_admin', first: 'Jordan', last: 'Principal (Fictional)' },
  { key: 'nurse', first: 'Riley', last: 'Nurse (Fictional)' },
  { key: 'teacher', first: 'Casey', last: 'Teacher (Fictional)' },
  { key: 'cafeteria', first: 'Morgan', last: 'Cafeteria (Fictional)' },
  { key: 'guardian', first: 'Taylor', last: 'Guardian (Fictional)' },
];

await connectDatabase(e.MONGODB_URI);
try {
  await syncPermissionCatalog();
  const passwordHash = await hashPassword(e.SEED_PASSWORD);

  let school = await School.findOne({ slug: 'maple-grove-demo' });
  school ??= await School.create({
    name: 'Maple Grove Demo School (FICTIONAL)',
    slug: 'maple-grove-demo',
    timezone: 'America/Chicago',
    status: 'active',
    address: {
      line1: '100 Example Street',
      city: 'Exampleville',
      region: 'IL',
      postalCode: '00000',
      country: 'US',
    },
  });
  if (!(await SchoolSubscription.exists({ schoolId: school._id }))) {
    await SchoolSubscription.create({ schoolId: school._id, plan: 'trial', status: 'trialing', seats: 50 });
  }

  /** @type {Record<string, any>} */
  const users = {};
  for (const p of people) {
    const email = `${p.key.replace('_', '.')}@${DOMAIN}`;
    let user = await User.findOne({ email });
    user ??= await User.create({
      email,
      passwordHash,
      name: { first: p.first, last: p.last },
      emailVerifiedAt: new Date(),
      platformRole: p.key === 'super_admin' ? 'super_admin' : null,
    });
    if (
      /** @type {readonly string[]} */ (ROLE_KEYS).includes(p.key) &&
      !(await SchoolMembership.exists({ schoolId: school._id, userId: user._id }))
    ) {
      await SchoolMembership.create({
        schoolId: school._id,
        userId: user._id,
        roles: [p.key],
        status: 'active',
      });
    }
    users[p.key] = user;
    console.log(`  ${p.key.padEnd(13)} ${email}`);
  }

  // School structure and clearly fictional students .
  const upsert = async (Model, filter, doc) =>
    (await Model.findOne({ schoolId: school._id, ...filter })) ??
    (await Model.create({ schoolId: school._id, ...filter, ...doc }));
  await upsert(Department, { name: 'Student Services' }, {});
  const room3 = await upsert(Classroom, { name: 'Room 12', academicYear: '2026-2027' }, { grade: '3' });
  const room5 = await upsert(Classroom, { name: 'Room 21', academicYear: '2026-2027' }, { grade: '5' });
  const club = await upsert(StudentGroup, { name: 'Robotics Club' }, { kind: 'club' });
  const fictional = [
    {
      studentNumber: 'DEMO-0001',
      firstName: 'Ada',
      lastName: 'Example',
      grade: '5',
      classroomId: room5._id,
      groupIds: [club._id],
    },
    {
      studentNumber: 'DEMO-0002',
      firstName: 'Ben',
      lastName: 'Sample',
      grade: '5',
      classroomId: room5._id,
      groupIds: [],
    },
    {
      studentNumber: 'DEMO-0003',
      firstName: 'Cleo',
      lastName: 'Placeholder',
      grade: '3',
      classroomId: room3._id,
      groupIds: [club._id],
    },
    {
      studentNumber: 'DEMO-0004',
      firstName: 'Dev',
      lastName: 'Fictitious',
      grade: '3',
      classroomId: room3._id,
      groupIds: [],
    },
  ];
  const students = [];
  for (const f of fictional) {
    students.push(
      await upsert(
        Student,
        { studentNumber: f.studentNumber },
        {
          ...f,
          dateOfBirth: null,
          emergencyContacts: [
            { name: 'Fictional Contact', relationship: 'parent', phone: '555-0100', priority: 1 },
          ],
        },
      ),
    );
  }
  // The teacher is assigned to Room 21 only, so they see two of the four students.
  await SchoolMembership.updateOne(
    { schoolId: school._id, userId: users.teacher._id },
    { $set: { assignedClassroomIds: [room5._id] } },
  );
  if (
    !(await StudentGuardian.exists({
      schoolId: school._id,
      studentId: students[0]._id,
      userId: users.guardian._id,
    }))
  ) {
    await StudentGuardian.create({
      schoolId: school._id,
      studentId: students[0]._id,
      userId: users.guardian._id,
      relationship: 'parent',
      isPrimary: true,
      verifiedAt: new Date(),
    });
  }
  // Fictional clinical data for DEMO-0001 only: one verified allergy, one approved plan and one
  // allergy left unverified (so staff can see the review state; teachers and guardians cannot).
  // This is placeholder content for trying the app, not medical guidance.
  const ada = students[0];
  const nurseId = users.nurse._id;
  if (!(await AllergyRecord.exists({ schoolId: school._id, studentId: ada._id }))) {
    const peanut = await createAllergy({
      schoolId: school._id,
      studentId: ada._id,
      actorId: nurseId,
      req: undefined,
      body: allergyRecordInputSchema.parse({
        allergenLabel: 'Peanut',
        category: 'food',
        recordedSeverity: { asRecorded: 'As written on the (fictional) physician form', level: 'severe' },
        documentedSymptoms: 'FICTIONAL EXAMPLE: hives, lip swelling',
        avoidanceInstructions: 'FICTIONAL EXAMPLE: peanut-free table; check labels',
        source: 'physician_form',
      }),
    });
    await verifyAllergy({
      schoolId: school._id,
      studentId: ada._id,
      recordId: peanut._id,
      decision: 'verified',
      note: 'Seeded demo record',
      actorId: nurseId,
      req: undefined,
    });
    await createAllergy({
      schoolId: school._id,
      studentId: ada._id,
      actorId: nurseId,
      req: undefined,
      body: allergyRecordInputSchema.parse({
        allergenLabel: 'Sesame',
        category: 'food',
        documentedSymptoms: 'FICTIONAL EXAMPLE: reported by family, awaiting form',
        source: 'parent_report',
      }),
    });
  }
  if (!(await EmergencyPlan.exists({ schoolId: school._id, studentId: ada._id }))) {
    const draft = await createDraft({
      schoolId: school._id,
      studentId: ada._id,
      actorId: nurseId,
      req: undefined,
      body: planDraftInputSchema.parse({
        changeSummary: 'Seeded demo plan',
        content: {
          sections: [
            {
              key: 'warning_signs',
              title: 'Warning signs',
              paragraphs: [
                { text: 'FICTIONAL EXAMPLE: hives, swelling of lips or face.' },
                { text: 'FICTIONAL EXAMPLE: coughing, wheezing or trouble breathing.' },
              ],
            },
            {
              key: 'response_steps',
              title: 'What to do',
              paragraphs: [
                { text: 'FICTIONAL EXAMPLE: follow the prescriber’s written instructions.' },
                { text: 'FICTIONAL EXAMPLE: call emergency services, then the family and the nurse.' },
              ],
            },
            {
              key: 'medication_location',
              title: 'Where medication is kept',
              paragraphs: [{ text: 'FICTIONAL EXAMPLE: nurse office, labelled box.' }],
            },
          ],
        },
      }),
    });
    await submitVersion({
      schoolId: school._id,
      studentId: ada._id,
      versionId: draft.id,
      actorId: nurseId,
      req: undefined,
    });
    const today = localDate(school.timezone);
    await approveVersion({
      tenant: { schoolId: school._id, school },
      studentId: ada._id,
      versionId: draft.id,
      actorId: nurseId,
      req: undefined,
      body: planApprovalSchema.parse({
        approvingAuthority: {
          name: 'Dr. Example (FICTIONAL)',
          credential: 'MD',
          organization: 'Sample Clinic',
        },
        approvalDate: today,
        reviewDate: addDays(today, 365),
        attestation: true,
      }),
    });
  }
  console.log(
    '  clinical      DEMO-0001: 1 verified + 1 unverified allergy, 1 approved plan (all fictional)',
  );
  // Cafeteria: one fictional menu item for today, not yet reviewed.
  {
    const servedOn = localDate(school.timezone);
    const name = 'Satay noodle bowl (FICTIONAL)';
    if (!(await MenuItem.exists({ schoolId: school._id, name, servedOn })))
      await MenuItem.create({
        schoolId: school._id,
        name,
        servedOn,
        mealPeriod: 'lunch',
        ingredientsText: 'Rice noodles, peanut sauce, carrots, lime',
        declaredAllergens: [],
        notes: 'Fictional development menu item.',
      });
  }
  console.log('  cafeteria     1 fictional menu item for today (not reviewed)');
  console.log('  structure     1 department, 2 classrooms, 1 group; 4 fictional students; teacher → Room 21');
  console.log(`Seeded "${school.name}" (${school.id}). All accounts use SEED_PASSWORD.`);
} finally {
  await disconnectDatabase();
}
