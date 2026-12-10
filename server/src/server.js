// @ts-check
import { env } from './config/env.js';
import { logger } from './utils/logger.js';
import { connectDatabase, disconnectDatabase } from './db/connection.js';
import { syncPermissionCatalog } from './modules/roles/permission.model.js';
import { createApp } from './app.js';
import { schedulePlanMaintenance } from './modules/emergency-plans/plans.service.js';
import { scheduleTrainingMaintenance } from './modules/training/training.service.js';
import { scheduleDrillMaintenance } from './modules/incidents/drills.service.js';
import { scheduleAnalyticsMaintenance } from './modules/analytics/activity.service.js';
import { scheduleTaskMaintenance } from './modules/tasks/tasks.service.js';
import { scheduleGuideMaintenance } from './modules/guidance/guides.service.js';

import dns from "dns"
dns.setServers(["1.1.1.1", "8.8.8.8"])

async function main() {
  const e = env();
  await connectDatabase(e.MONGODB_URI);
  await syncPermissionCatalog();
  const app = createApp();
  // Background jobs (plan expiry and reminders; training, drill, task and guide reminders; activity aggregation) share the PLAN_JOBS_ENABLED switch.
  const stops = e.planJobsEnabled
    ? [
      schedulePlanMaintenance(),
      scheduleTrainingMaintenance(),
      scheduleDrillMaintenance(),
      scheduleAnalyticsMaintenance(),
      scheduleTaskMaintenance(),
      scheduleGuideMaintenance(),
    ]
    : [];
  const stopJobs = () => stops.forEach((stop) => stop());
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
