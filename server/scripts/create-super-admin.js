// Create or promote a platform super admin.
// Usage: npm run create-super-admin -- <email>     (password read from SUPER_ADMIN_PASSWORD for new accounts)
// The password is never accepted as a command-line argument so it cannot end up in shell history.
import { PASSWORD_MIN_LENGTH, emailSchema } from '@allergy-school/shared';
import { env } from '../src/config/env.js';
import { connectDatabase, disconnectDatabase } from '../src/db/connection.js';
import { User } from '../src/modules/users/user.model.js';
import { hashPassword } from '../src/modules/auth/password.service.js';
import { recordAudit } from '../src/modules/audit/audit.service.js';

const parsed = emailSchema.safeParse(process.argv[2] ?? '');
if (!parsed.success) {
  console.error('Usage: npm run create-super-admin -- <email>');
  process.exit(1);
}
const email = parsed.data;
const e = env();
await connectDatabase(e.MONGODB_URI);
try {
  let user = await User.findOne({ email });
  if (user) {
    // The email is typed by the operator; no credential is hardcoded here.
    user.platformRole = 'super_admin'; // nosemgrep: node_username
    await user.save();
    console.log(`Promoted existing account ${email} to super admin.`);
  } else {
    const password = process.env.SUPER_ADMIN_PASSWORD ?? '';
    if (password.length < PASSWORD_MIN_LENGTH) {
      console.error(
        `Set SUPER_ADMIN_PASSWORD (at least ${PASSWORD_MIN_LENGTH} characters) to create a new account.`,
      );
      process.exitCode = 1;
    } else {
      user = await User.create({
        email,
        passwordHash: await hashPassword(password),
        emailVerifiedAt: new Date(),
        platformRole: 'super_admin',
        name: { first: 'Platform', last: 'Administrator' },
      });
      console.log(`Created super admin ${email}.`);
    }
  }
  if (user)
    await recordAudit({
      action: 'platform.super_admin_granted',
      actorId: null,
      entity: { type: 'User', id: user._id },
      metadata: { via: 'cli' },
    });
} finally {
  await disconnectDatabase();
}
