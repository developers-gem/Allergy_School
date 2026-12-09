// @ts-check
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { env } from '../../config/env.js';
import { safeEqual } from '../../utils/crypto.js';

/**
 * Object storage behind one interface.
 * - `local`: files on disk; upload/download URLs are short-lived HMAC-signed API paths
 *   (`/api/v1/storage/objects/:token`). Development and tests only (production refuses it).
 * - `s3`: S3 or MinIO with presigned URLs. The browser talks to the bucket directly.
 * Storage keys are random and never derived from names, students or schools' identifiers.
 *
 * @typedef {object} Storage
 * @property {'local'|'s3'} driver
 * @property {(key: string, o: { contentType: string, sizeBytes: number, expiresIn: number }) => Promise<{ url: string, method: 'PUT', headers: Record<string,string> }>} uploadUrl
 * @property {(key: string, o: { contentType: string, filename: string, expiresIn: number }) => Promise<string>} downloadUrl
 * @property {(key: string) => Promise<{ size: number } | null>} stat
 * @property {(key: string, bytes: number) => Promise<Buffer>} readHead
 * @property {(key: string) => Promise<string>} sha256
 * @property {(key: string) => Promise<void>} remove
 * @property {(key: string) => AsyncIterable<Buffer> | Promise<AsyncIterable<Buffer>>} stream the object's bytes
 */

export const newStorageKey = () =>
  `obj/${randomBytes(4).toString('hex')}/${randomBytes(24).toString('base64url')}`;

let processSecret;
function signingSecret() {
  const configured = env().STORAGE_SIGNING_SECRET;
  if (configured) return configured;
  processSecret ??= randomBytes(32).toString('hex');
  return processSecret;
}

/** @param {Record<string, any>} payload */
export function signToken(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = createHmac('sha256', signingSecret()).update(body).digest('base64url');
  return `${body}.${sig}`;
}

/** @returns {Record<string, any> | null} payload when the signature is valid and the token not expired */
export function verifyToken(token, op) {
  const [body, sig] = String(token).split('.');
  if (!body || !sig) return null;
  const expected = createHmac('sha256', signingSecret()).update(body).digest('base64url');
  if (!safeEqual(sig, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (payload.op !== op || typeof payload.exp !== 'number' || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

const KEY_RE = /^obj\/[a-f0-9]{8}\/[A-Za-z0-9_-]{32}$/;

function localStorage() {
  const root = resolve(env().STORAGE_LOCAL_DIR);
  const pathOf = (key) => {
    if (!KEY_RE.test(key)) throw new Error('Invalid storage key');
    return join(root, ...key.split('/'));
  };
  return /** @type {Storage} */ ({
    driver: 'local',
    root,
    pathOf,
    async uploadUrl(key, o) {
      const token = signToken({
        op: 'put',
        k: key,
        ct: o.contentType,
        max: o.sizeBytes,
        exp: Date.now() + o.expiresIn * 1000,
      });
      return {
        url: `/api/v1/storage/objects/${token}`,
        method: 'PUT',
        headers: { 'Content-Type': o.contentType },
      };
    },
    async downloadUrl(key, o) {
      const token = signToken({
        op: 'get',
        k: key,
        ct: o.contentType,
        fn: o.filename,
        exp: Date.now() + o.expiresIn * 1000,
      });
      return `/api/v1/storage/objects/${token}`;
    },
    async stat(key) {
      try {
        // eslint-disable-next-line security/detect-non-literal-fs-filename -- validated random key under the storage root
        return { size: (await stat(pathOf(key))).size };
      } catch {
        return null;
      }
    },
    async readHead(key, bytes) {
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- validated random key under the storage root
      const fh = await open(pathOf(key), 'r');
      try {
        const buf = Buffer.alloc(bytes);
        const { bytesRead } = await fh.read(buf, 0, bytes, 0);
        return buf.subarray(0, bytesRead);
      } finally {
        await fh.close();
      }
    },
    async sha256(key) {
      const hash = createHash('sha256');
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- validated random key under the storage root
      for await (const chunk of createReadStream(pathOf(key))) hash.update(chunk);
      return hash.digest('hex');
    },
    async remove(key) {
      await rm(pathOf(key), { force: true });
    },
    /** Used by the local upload endpoint only. */
    async write(key, data) {
      const p = pathOf(key);
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- validated random key under the storage root
      await mkdir(resolve(p, '..'), { recursive: true });
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- validated random key under the storage root
      await writeFile(p, data);
    },
    stream(key) {
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- validated random key under the storage root
      return createReadStream(pathOf(key));
    },
  });
}

async function s3Storage() {
  const e = env();
  const { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand, DeleteObjectCommand } =
    await import('@aws-sdk/client-s3');
  const { getSignedUrl } = await import('@aws-sdk/s3-request-presigner');
  const client = new S3Client({
    region: e.S3_REGION,
    endpoint: e.S3_ENDPOINT || undefined,
    forcePathStyle: e.S3_FORCE_PATH_STYLE,
    credentials: { accessKeyId: e.S3_ACCESS_KEY_ID, secretAccessKey: e.S3_SECRET_ACCESS_KEY },
  });
  const Bucket = e.S3_BUCKET;
  const disposition = (filename) => `attachment; filename="${filename.replace(/[^\w.\- ]/g, '_')}"`;
  return /** @type {Storage} */ ({
    driver: 's3',
    async uploadUrl(key, o) {
      const url = await getSignedUrl(
        client,
        new PutObjectCommand({ Bucket, Key: key, ContentType: o.contentType, ContentLength: o.sizeBytes }),
        { expiresIn: o.expiresIn },
      );
      return { url, method: 'PUT', headers: { 'Content-Type': o.contentType } };
    },
    async downloadUrl(key, o) {
      return getSignedUrl(
        client,
        new GetObjectCommand({
          Bucket,
          Key: key,
          ResponseContentType: o.contentType,
          ResponseContentDisposition: disposition(o.filename),
          ResponseCacheControl: 'no-store',
        }),
        { expiresIn: o.expiresIn },
      );
    },
    async stat(key) {
      try {
        const r = await client.send(new HeadObjectCommand({ Bucket, Key: key }));
        return { size: Number(r.ContentLength ?? 0) };
      } catch {
        return null;
      }
    },
    async readHead(key, bytes) {
      const r = await client.send(new GetObjectCommand({ Bucket, Key: key, Range: `bytes=0-${bytes - 1}` }));
      return Buffer.from(await /** @type {any} */ (r.Body).transformToByteArray());
    },
    async sha256(key) {
      const r = await client.send(new GetObjectCommand({ Bucket, Key: key }));
      const hash = createHash('sha256');
      for await (const chunk of /** @type {any} */ (r.Body)) hash.update(chunk);
      return hash.digest('hex');
    },
    async remove(key) {
      await client.send(new DeleteObjectCommand({ Bucket, Key: key }));
    },
    async stream(key) {
      const r = await client.send(new GetObjectCommand({ Bucket, Key: key }));
      return /** @type {AsyncIterable<Buffer>} */ (/** @type {any} */ (r.Body));
    },
  });
}

/** @type {Promise<Storage & Record<string, any>> | undefined} */
let instance;
/** @returns {Promise<Storage & Record<string, any>>} */
export function storage() {
  instance ??= env().STORAGE_DRIVER === 's3' ? s3Storage() : Promise.resolve(localStorage());
  return instance;
}
/** Test helper. */
export function resetStorage() {
  instance = undefined;
}

/** Magic-byte check: the declared type must match the file's first bytes. @param {Buffer} head */
export function sniffMime(head) {
  if (head.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return 'image/png';
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg';
  return null;
}
