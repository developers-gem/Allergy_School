// @ts-check
import { z } from 'zod';
import { OpenAPIRegistry, OpenApiGeneratorV31, extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';

extendZodWithOpenApi(z);

const errorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional(),
    requestId: z.string(),
  }),
});

/**
 * Build the OpenAPI 3.1 document from the route registry.
 * @param {import('./route.js').RouteDef[]} routes
 */
export function buildOpenApiDocument(routes) {
  const registry = new OpenAPIRegistry();
  registry.registerComponent('securitySchemes', 'bearerAuth', {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'JWT',
  });
  const ErrorResponse = registry.register('ErrorResponse', errorSchema);

  for (const def of routes) {
    const path = def.path.replace(/:([A-Za-z]+)/g, '{$1}');
    const secured = def.access !== 'public';
    /** @type {Record<string, any>} */
    const request = {};
    if (def.params) request.params = def.params;
    if (def.query) request.query = def.query;
    if (def.body) request.body = { content: { 'application/json': { schema: def.body } } };
    const permission = def.permission
      ? ` Requires permission: \`${[def.permission].flat().join('`, `')}\`.`
      : '';
    const accessNote = {
      public: 'Public.',
      user: 'Authenticated user.',
      school: 'Active school member.',
      platform: 'Platform super admin.',
    }[def.access];
    registry.registerPath({
      method: def.method,
      path,
      tags: [def.tag],
      summary: def.summary,
      description: `${accessNote}${permission}`,
      security: secured ? [{ bearerAuth: [] }] : [],
      request,
      responses: {
        [def.status ?? 200]: { description: 'Success. Body is `{ data }` (lists add `meta`).' },
        ...(def.body || def.query
          ? {
              422: {
                description: 'Validation failed',
                content: { 'application/json': { schema: ErrorResponse } },
              },
            }
          : {}),
        ...(secured
          ? {
              401: {
                description: 'Not authenticated',
                content: { 'application/json': { schema: ErrorResponse } },
              },
            }
          : {}),
        ...(def.access === 'school' || def.access === 'platform'
          ? {
              403: { description: 'Forbidden', content: { 'application/json': { schema: ErrorResponse } } },
              404: {
                description: 'Not found (also returned for schools you do not belong to)',
                content: { 'application/json': { schema: ErrorResponse } },
              },
            }
          : {}),
      },
    });
  }

  return new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'Allergy School API',
      version: '1.0.0',
      description:
        'REST API shared by the Allergy School web app (PWA) and Flutter mobile app. All paths are under /api/v1.',
    },
    servers: [{ url: '/api/v1' }],
  });
}
