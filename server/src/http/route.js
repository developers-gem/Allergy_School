// @ts-check
import { Router } from 'express';
import { z } from 'zod';
import { PERMISSION_KEYS } from '@allergy-school/shared';
import { authenticate } from '../middleware/authenticate.js';
import { resolveTenant } from '../middleware/tenant.js';
import { requirePlatformAdmin } from '../middleware/platform.js';
import { errors } from '../utils/api-error.js';

/**
 * @typedef {'public' | 'user' | 'school' | 'platform'} Access
 * public   – no token (login, invitation preview…)
 * user     – any authenticated, active user (own profile)
 * school   – active membership in :schoolId + listed permission(s)
 * platform – platform super admin
 *
 * @typedef {object} RouteDef
 * @property {'get'|'post'|'patch'|'put'|'delete'} method
 * @property {string} path Express path relative to /api/v1, e.g. /schools/:schoolId/members
 * @property {Access} access
 * @property {string | string[]} [permission] required for access='school'
 * @property {string} summary
 * @property {string} tag
 * @property {z.ZodTypeAny} [body]
 * @property {z.ZodTypeAny} [query]
 * @property {z.ZodTypeAny} [params]
 * @property {number} [status] success status (default 200)
 * @property {import('express').RequestHandler[]} [before] extra middleware (e.g. rate limiting)
 * @property {import('express').RequestHandler} [afterAuth] per-user middleware run once the caller is known (e.g. a per-user rate limit)
 * @property {(ctx: RouteContext) => Promise<unknown>} handler
 *
 * @typedef {object} RouteContext
 * @property {import('express').Request} req
 * @property {import('express').Response} res
 * @property {any} body
 * @property {any} query
 * @property {any} params
 * @property {{ userId: string, user: any, sessionId: string } | undefined} auth
 * @property {{ schoolId: string, school: any, membership: any, permissions: Set<string> } | undefined} tenant
 */

/** Marker for paged results: handler returns paged(items, meta). */
export class Paged {
  constructor(data, meta) {
    this.data = data;
    this.meta = meta;
  }
}
export const paged = (data, meta) => new Paged(data, meta);

/** @param {z.ZodTypeAny | undefined} schema @param {unknown} value @param {string} location */
function parse(schema, value, location) {
  if (!schema) return value;
  const result = schema.safeParse(value ?? {});
  if (!result.success) {
    throw errors.validation(
      result.error.issues.map((i) => ({ location, path: i.path.join('.'), message: i.message })),
    );
  }
  return result.data;
}

/**
 * Create a module router whose routes are recorded in `registry` (used for OpenAPI and for the
 * test that proves every school route declares a permission).
 * @param {RouteDef[]} registry
 */
export function createModuleRouter(registry) {
  const router = Router();
  /** @param {RouteDef} def */
  function route(def) {
    if (def.access === 'school') {
      const perms = [def.permission ?? []].flat();
      if (!perms.length)
        throw new Error(`School route ${def.method.toUpperCase()} ${def.path} must declare a permission`);
      const unknown = perms.filter((p) => !PERMISSION_KEYS.includes(p));
      if (unknown.length) throw new Error(`Unknown permission(s) ${unknown.join(', ')} on ${def.path}`);
      if (!def.path.startsWith('/schools/:schoolId'))
        throw new Error(`School route must be under /schools/:schoolId: ${def.path}`);
    }
    if (def.path.startsWith('/schools/:schoolId') && def.access !== 'school') {
      throw new Error(`Route under /schools/:schoolId must use access 'school': ${def.path}`);
    }
    if (def.path.startsWith('/platform') && def.access !== 'platform') {
      throw new Error(`Route under /platform must use access 'platform': ${def.path}`);
    }
    registry.push(def);

    /** @type {import('express').RequestHandler[]} */
    const chain = [...(def.before ?? [])];
    if (def.access !== 'public') chain.push(authenticate);
    if (def.afterAuth) chain.push(def.afterAuth);
    if (def.access === 'school') {
      chain.push(resolveTenant);
      const perms = [def.permission].flat();
      chain.push((req, _res, next) => {
        // @ts-ignore - set by resolveTenant
        const granted = req.tenant.permissions;
        if (!perms.every((p) => granted.has(p))) return next(errors.forbidden());
        return next();
      });
    }
    if (def.access === 'platform') chain.push(requirePlatformAdmin);

    chain.push(async (req, res) => {
      /** @type {RouteContext} */
      const ctx = {
        req,
        res,
        params: parse(def.params, req.params, 'params'),
        query: parse(def.query, req.query, 'query'),
        body: parse(def.body, req.body, 'body'),
        // @ts-ignore - set by middleware
        auth: req.auth,
        // @ts-ignore - set by middleware
        tenant: req.tenant,
      };
      const result = await def.handler(ctx);
      // Streaming handlers (server-sent events) answer the request themselves.
      if (res.headersSent) return undefined;
      const status = def.status ?? 200;
      if (status === 204 || result === undefined) return res.status(status === 200 ? 204 : status).end();
      if (result instanceof Paged) return res.status(status).json({ data: result.data, meta: result.meta });
      return res.status(status).json({ data: result });
    });
    router[def.method](def.path, ...chain);
  }
  return { router, route };
}

/** Common params schemas. */
export const schoolParams = z.object({ schoolId: z.string().regex(/^[a-fA-F0-9]{24}$/) }).strict();
