// @ts-check
import express from 'express';
import { z } from 'zod';
import { FILE_MAX_BYTES, fileCreateSchema } from '@allergy-school/shared';
import { env } from '../../config/env.js';
import { schoolParams } from '../../http/route.js';
import { userLimiter } from '../../middleware/rate-limit.js';
import { objectIdSchema } from '../../utils/object-id.js';
import { loadStudentForStaff } from '../students/clinical.policy.js';
import { FileAsset } from './file-asset.model.js';
import * as files from './files.service.js';
import { storage, verifyToken } from './storage.js';

const fileParams = schoolParams.extend({ fileId: objectIdSchema }).strict();
const studentParams = schoolParams.extend({ studentId: objectIdSchema }).strict();

/** @param {(def: import('../../http/route.js').RouteDef) => void} route */
export function registerFileRoutes(route) {
  const tag = 'Files';
  const uploadLimit = userLimiter(() => env().RATE_LIMIT_UPLOAD_PER_MIN, 'upload');
  // `school.read` admits any member; the service decides (clinical staff, or a linked guardian).
  route({
    method: 'post',
    path: '/schools/:schoolId/files',
    access: 'school',
    permission: 'school.read',
    tag,
    params: schoolParams,
    body: fileCreateSchema,
    afterAuth: uploadLimit,
    status: 201,
    summary: 'Start a document upload (returns a short-lived upload URL). PDF, PNG or JPEG up to 10 MB',
    handler: ({ tenant, auth, body, req }) => files.createUpload(tenant, auth, body, req),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/files/:fileId/complete',
    access: 'school',
    permission: 'school.read',
    tag,
    params: fileParams,
    summary: 'Finish an upload: size and file-signature checks, checksum',
    handler: ({ tenant, auth, params, req }) => files.completeUpload(tenant, auth, params.fileId, req),
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/files/:fileId',
    access: 'school',
    permission: 'school.read',
    tag,
    params: fileParams,
    summary: 'File metadata (clinical staff in scope, or the uploader)',
    handler: ({ tenant, auth, params }) => files.getFile(tenant, auth, params.fileId),
  });
  route({
    method: 'post',
    path: '/schools/:schoolId/files/:fileId/download-url',
    access: 'school',
    permission: 'school.read',
    tag,
    params: fileParams,
    summary: 'Issue a short-lived download URL (audited)',
    handler: ({ tenant, auth, params, req }) => files.downloadUrl(tenant, auth, params.fileId, req),
  });
  route({
    method: 'get',
    path: '/schools/:schoolId/students/:studentId/files',
    access: 'school',
    permission: ['student.read', 'allergy.write'],
    tag,
    params: studentParams,
    summary: 'Documents on file for a student (clinical staff)',
    handler: async ({ tenant, params }) => {
      await loadStudentForStaff(tenant, params.studentId);
      return files.listStudentFiles(tenant, params.studentId);
    },
  });
}

/**
 * Local storage endpoints (development and tests only). The signed token is the authorization:
 * it names one object, one operation, the content type and an expiry of minutes.
 * @param {import('express').Express} app
 */
export function registerLocalStorageRoutes(app) {
  const tokenParam = z.string().max(2000);
  app.put(
    '/api/v1/storage/objects/:token',
    express.raw({ type: () => true, limit: FILE_MAX_BYTES }),
    async (req, res, next) => {
      try {
        const token = verifyToken(tokenParam.parse(req.params.token), 'put');
        if (!token)
          return res.status(403).json({
            error: {
              code: 'URL_EXPIRED',
              message: 'This upload link is invalid or expired.',
              requestId: req.id,
            },
          });
        if (req.headers['content-type'] !== token.ct)
          return res.status(400).json({
            error: { code: 'BAD_CONTENT_TYPE', message: 'Content type does not match.', requestId: req.id },
          });
        const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (!body.length || body.length > token.max)
          return res.status(413).json({
            error: { code: 'BAD_SIZE', message: 'The file size does not match.', requestId: req.id },
          });
        // nosemgrep: node_nosqli_injection -- token.k comes from a verified HMAC-signed token
        const pending = await FileAsset.findOne({ storageKey: token.k, status: 'pending_upload' })
          .setOptions({ crossTenant: true })
          .lean();
        if (!pending)
          return res.status(409).json({
            error: {
              code: 'FILE_NOT_PENDING',
              message: 'This upload is already finished.',
              requestId: req.id,
            },
          });
        await (await storage()).write(token.k, body);
        return res.status(204).end();
      } catch (err) {
        return next(err);
      }
    },
  );
  app.get('/api/v1/storage/objects/:token', async (req, res, next) => {
    try {
      const token = verifyToken(tokenParam.parse(req.params.token), 'get');
      if (!token)
        return res.status(403).json({
          error: {
            code: 'URL_EXPIRED',
            message: 'This download link is invalid or expired.',
            requestId: req.id,
          },
        });
      const store = await storage();
      if (!(await store.stat(token.k))) return res.status(404).end();
      res.set({
        'Content-Type': token.ct,
        'Content-Disposition': `attachment; filename="${String(token.fn).replace(/[^\w.\- ]/g, '_')}"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      // The local driver returns a Node read stream (development and tests only).
      /** @type {import('node:fs').ReadStream} */ (store.stream(token.k)).on('error', next).pipe(res);
    } catch (err) {
      next(err);
    }
  });
}
