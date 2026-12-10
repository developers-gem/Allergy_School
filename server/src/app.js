// @ts-check


import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { pinoHttp } from 'pino-http';
import mongoose from 'mongoose';
import swaggerUi from 'swagger-ui-express';
import { env } from './config/env.js';
import { logger } from './utils/logger.js';
import { requestId } from './middleware/request-id.js';
import { rejectOperatorKeys } from './middleware/reject-operator-keys.js';
import { limiter } from './middleware/rate-limit.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { createModuleRouter } from './http/route.js';
import { buildOpenApiDocument } from './http/openapi.js';
import { registerAuthRoutes } from './modules/auth/auth.routes.js';
import { registerMeRoutes } from './modules/users/me.routes.js';
import { registerDeviceRoutes } from './modules/devices/devices.routes.js';
import { registerSchoolRoutes } from './modules/schools/schools.routes.js';
import { registerMemberRoutes } from './modules/memberships/members.routes.js';
import { registerInvitationRoutes } from './modules/invitations/invitations.routes.js';
import { registerRoleRoutes } from './modules/roles/roles.routes.js';
import { registerAuditRoutes } from './modules/audit/audit.routes.js';
import { registerPlatformRoutes } from './modules/platform/platform.routes.js';
import { registerStructureRoutes } from './modules/structure/structure.routes.js';
import { registerStudentRoutes } from './modules/students/students.routes.js';
import { registerStudentRecordRoutes } from './modules/students/record.routes.js';
import { registerAllergyRoutes } from './modules/allergies/allergies.routes.js';
import { registerPlanRoutes } from './modules/emergency-plans/plans.routes.js';
import { registerNotificationRoutes } from './modules/notifications/notifications.routes.js';
import { registerRealtimeRoutes } from './modules/realtime/realtime.routes.js';
import { registerMessageRoutes } from './modules/messages/messages.routes.js';
import { registerTrainingRoutes } from './modules/training/training.routes.js';
import { registerPlanQuestionRoutes } from './modules/plan-questions/plan-questions.routes.js';
import { registerTranslationRoutes } from './modules/translations/translations.routes.js';
import { registerFamilyRoutes } from './modules/family/family.routes.js';
import { registerIncidentRoutes } from './modules/incidents/incidents.routes.js';
import { registerAnalyticsRoutes } from './modules/analytics/analytics.routes.js';
import { registerTaskRoutes } from './modules/tasks/tasks.routes.js';
import { registerGuidanceRoutes } from './modules/guidance/guidance.routes.js';
import { registerCafeteriaRoutes } from './modules/cafeteria/cafeteria.routes.js';
import { registerFileRoutes, registerLocalStorageRoutes } from './modules/files/files.routes.js';

/**
 * @param {{ authPerMinute?: number, generalPerMinute?: number }} [options]
 */
export function createApp(options = {}) {
  const e = env();
  const app = express();
  app.disable('x-powered-by'); // nosemgrep: helmet_header_x_powered_by -- disabled here
  app.set('trust proxy', e.TRUST_PROXY);

  app.use(requestId);
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => /** @type {any} */(req).id,
      // Bodies are never logged; headers are redacted by the logger config.
      serializers: {
        req: (req) => ({ id: req.id, method: req.method, url: req.url }),
        res: (res) => ({ statusCode: res.statusCode }),
      },
      autoLogging: { ignore: (req) => req.url?.startsWith('/api/v1/health') ?? false },
    }),
  );
  // The API answers JSON only, so its policy forbids everything a document could load or embed.
  // nosemgrep: helmet_header_check_csp, helmet_header_referrer_policy -- both set below
  const apiHeaders = helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'none'"],
      },
    },
    strictTransportSecurity: e.isProduction ? { maxAge: 31_536_000, includeSubDomains: true } : false,
    referrerPolicy: { policy: 'no-referrer' },
    crossOriginResourcePolicy: { policy: 'same-site' },
  });
  // Development API docs (Swagger UI) get their own, looser headers below.
  app.use((req, res, next) => (req.path.startsWith('/api/docs') ? next() : apiHeaders(req, res, next)));
  app.use((_req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
    next();
  });
  // School and health data must never sit in browser, proxy or service-worker caches.
  app.use('/api/v1', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use(
    cors({
      origin: (origin, cb) => cb(null, !origin || e.corsOrigins.includes(origin)),
      credentials: true,
      allowedHeaders: [
        'Authorization',
        'Content-Type',
        'X-Client',
        'X-Request-Id',
        'X-Requested-With',
        'Idempotency-Key',
        'If-Match',
      ],
      exposedHeaders: ['X-Request-Id', 'ETag'],
    }),
  );
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  app.use(rejectOperatorKeys);
  app.use('/api/v1', limiter(options.generalPerMinute ?? e.RATE_LIMIT_GENERAL_PER_MIN, 'general'));

  // Health checks (no auth): liveness and readiness.
  app.get('/api/v1/health', (_req, res) => res.json({ data: { status: 'ok' } }));
  app.get('/api/v1/health/ready', (_req, res) => {
    const ready = mongoose.connection.readyState === 1;
    res.status(ready ? 200 : 503).json({ data: { status: ready ? 'ready' : 'unavailable' } });
  });

  /** @type {import('./http/route.js').RouteDef[]} */
  const registry = [];
  const { router, route } = createModuleRouter(registry);
  const authLimiter = limiter(options.authPerMinute ?? e.RATE_LIMIT_AUTH_PER_MIN, 'auth');
  registerAuthRoutes(route, { authLimiter });
  registerMeRoutes(route);
  registerDeviceRoutes(route);
  registerPlatformRoutes(route);
  registerSchoolRoutes(route);
  registerMemberRoutes(route);
  registerInvitationRoutes(route, { authLimiter });
  registerRoleRoutes(route);
  registerAuditRoutes(route);
  registerStructureRoutes(route);
  registerStudentRoutes(route);
  registerStudentRecordRoutes(route);
  registerAllergyRoutes(route);
  registerPlanRoutes(route);
  registerFileRoutes(route);
  registerCafeteriaRoutes(route);
  registerNotificationRoutes(route);
  registerRealtimeRoutes(route);
  registerMessageRoutes(route);
  registerTrainingRoutes(route);
  registerPlanQuestionRoutes(route);
  registerTranslationRoutes(route);
  registerFamilyRoutes(route);
  registerIncidentRoutes(route);
  registerAnalyticsRoutes(route);
  registerTaskRoutes(route);
  registerGuidanceRoutes(route);
  if (e.STORAGE_DRIVER === 'local') registerLocalStorageRoutes(app);
  app.use('/api/v1', router);

  const openapi = buildOpenApiDocument(registry);
  app.locals.routes = registry;
  app.locals.openapi = openapi;
  app.get('/api/v1/openapi.json', (_req, res) => res.json(openapi));
  if (e.apiDocsEnabled) {
    // Swagger UI needs inline scripts/styles; relax CSP for this path only.
    // nosemgrep: helmet_feature_disabled -- docs are off in production (apiDocsEnabled)
    app.use('/api/docs', helmet({ contentSecurityPolicy: false }), swaggerUi.serve, swaggerUi.setup(openapi));
  }

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
