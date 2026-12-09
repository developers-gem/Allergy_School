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
import { EmergencyDrill } from '../src/modules/incidents/incident.models.js';
import { OperationalTask, TaskHistory } from '../src/modules/tasks/task.models.js';
import { Student } from '../src/modules/students/student.model.js';
import { StudentGuardian } from '../src/modules/students/student-guardian.model.js';
import { allergyRecordInputSchema, planApprovalSchema, planDraftInputSchema } from '@allergy-school/shared';
import { AllergyRecord } from '../src/modules/allergies/allergy-record.model.js';
import { MenuItem } from '../src/modules/cafeteria/cafeteria.models.js';
import { EmergencyPlan } from '../src/modules/emergency-plans/plan.model.js';
import { createAllergy, verifyAllergy } from '../src/modules/allergies/allergies.service.js';
import { courseInputSchema } from '@allergy-school/shared';
import { TrainingAssignment, TrainingCourse } from '../src/modules/training/training.models.js';
import { createCourse, setCourseStatus } from '../src/modules/training/training.service.js';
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
  // Training: one fictional, published course assigned to teachers and cafeteria staff.
  {
    const title = 'Allergy awareness basics (FICTIONAL)';
    if (!(await TrainingCourse.exists({ schoolId: school._id, title }))) {
      const actorId = users.school_admin._id;
      const body = courseInputSchema.parse({
        title,
        category: 'allergy_awareness',
        description: 'Fictional development course. Not real medical training.',
        audienceRoles: ['teacher', 'cafeteria'],
        renewalIntervalMonths: 12,
        passMark: 80,
        modules: [
          {
            title: 'Recognising a reaction',
            durationMinutes: 5,
            body: 'Fictional training text. Reactions can include hives, swelling and trouble breathing. Always follow the child’s approved emergency plan, and never wait to see whether symptoms pass.',
            questions: [
              {
                id: 'q1',
                prompt: 'A child with a food allergy has trouble breathing. What comes first?',
                options: [
                  { id: 'a', text: 'Wait to see whether it passes' },
                  { id: 'b', text: 'Follow the child’s approved emergency plan' },
                  { id: 'c', text: 'Call the family and ask what to do' },
                ],
                correctOptionIds: ['b'],
              },
              {
                id: 'q2',
                prompt: 'Which of these can be signs of a reaction? Choose all that apply.',
                options: [
                  { id: 'a', text: 'Hives' },
                  { id: 'b', text: 'Swelling of the lips' },
                  { id: 'c', text: 'Yawning' },
                ],
                correctOptionIds: ['a', 'b'],
              },
            ],
          },
          {
            title: 'Labels and cross-contact',
            durationMinutes: 5,
            body: 'Fictional training text. Read the full label every time, including may-contain and shared-equipment statements. If in doubt, do not serve.',
            questions: [
              {
                id: 'q3',
                prompt: 'A label says “may contain peanuts”. Is it safe for a child with a peanut allergy?',
                options: [
                  { id: 'a', text: 'Yes, it only may contain them' },
                  { id: 'b', text: 'No, treat it as unsafe and ask the nurse' },
                ],
                correctOptionIds: ['b'],
              },
            ],
          },
        ],
      });
      const course = await createCourse({ schoolId: school._id, body, actorId, req: undefined });
      await setCourseStatus({
        schoolId: school._id,
        courseId: course.id,
        status: 'published',
        actorId,
        req: undefined,
      });
      for (const role of ['teacher', 'cafeteria'])
        await TrainingAssignment.create({
          schoolId: school._id,
          courseId: course.id,
          target: { type: 'role', userId: null, role },
          dueDate: addDays(localDate(school.timezone), 30),
          createdBy: actorId,
        });
    }
  }
  console.log('  training      1 fictional course (3 questions), assigned to teachers and cafeteria');

  // One upcoming fictional drill for Room 21 (no incidents are seeded: they are real-world records).
  await upsert(
    EmergencyDrill,
    { classroomId: room5._id, scenario: 'Lunch-time allergy response (FICTIONAL)' },
    { scheduledFor: addDays(localDate(school.timezone), 14), createdBy: users.nurse._id },
  );
  console.log('  drills        1 scheduled fictional drill for Room 21');

  // One open fictional operational task for the teacher (no student details in task text).
  {
    const title = 'Check the classroom first-aid kit is stocked (FICTIONAL)';
    if (!(await OperationalTask.exists({ schoolId: school._id, title }))) {
      const t = await OperationalTask.create({
        schoolId: school._id,
        title,
        description: 'Fictional development task.',
        source: { kind: 'manual', refId: null },
        ownerId: users.teacher._id,
        priority: 'medium',
        dueDate: addDays(localDate(school.timezone), 7),
        status: 'open',
        createdBy: users.school_admin._id,
        updatedBy: users.school_admin._id,
      });
      await TaskHistory.create({
        schoolId: school._id,
        taskId: t._id,
        actorId: users.school_admin._id,
        action: 'created',
        to: 'open',
      });
    }
  }
  console.log('  tasks         1 open fictional task for the teacher');
  console.log('  structure     1 department, 2 classrooms, 1 group; 4 fictional students; teacher → Room 21');
  console.log(`Seeded "${school.name}" (${school.id}). All accounts use SEED_PASSWORD.`);
} finally {
  await disconnectDatabase();
}
