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
    console.log(`  ${p.key.padEnd(13)} ${email}`);
  }
  console.log(`Seeded "${school.name}" (${school.id}). All accounts use SEED_PASSWORD.`);
} finally {
  await disconnectDatabase();
}
