// Run emergency-plan expiry, review reminders and upload cleanup once (for cron or manual use).
// Usage: npm run jobs:plans -w server
import { env } from '../src/config/env.js';
import { connectDatabase, disconnectDatabase } from '../src/db/connection.js';
import { runPlanMaintenance } from '../src/modules/emergency-plans/plans.service.js';

await connectDatabase(env().MONGODB_URI);
try {
  console.log(JSON.stringify(await runPlanMaintenance()));
} finally {
  await disconnectDatabase();
}
