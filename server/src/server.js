// @ts-check
import { env } from './config/env.js';
import { logger } from './utils/logger.js';
import { connectDatabase, disconnectDatabase } from './db/connection.js';
import { syncPermissionCatalog } from './modules/roles/permission.model.js';
import { createApp } from './app.js';
import { schedulePlanMaintenance } from './modules/emergency-plans/plans.service.js';

async function main() {
  const e = env();
  await connectDatabase(e.MONGODB_URI);
  await syncPermissionCatalog();
  const app = createApp();
  const stopJobs = e.planJobsEnabled ? schedulePlanMaintenance() : () => {};
  const server = app.listen(e.PORT, () => logger.info({ port: e.PORT }, 'Allergy School API listening'));

  const shutdown = async (signal) => {
    logger.info({ signal }, 'Shutting down');
    stopJobs();
    server.close(async () => {
      await disconnectDatabase();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((err) => {
  logger.fatal({ err: { message: err.message } }, 'Failed to start');
  process.exit(1);
});
