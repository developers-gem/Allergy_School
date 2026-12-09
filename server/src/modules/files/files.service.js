// @ts-check
import { env } from '../../config/env.js';
import { ApiError, errors } from '../../utils/api-error.js';
import { recordAudit } from '../audit/audit.service.js';
import { canAccessStudent } from '../students/students.policy.js';
import { isClinical, loadStudentForFamily } from '../students/clinical.policy.js';
import { Student } from '../students/student.model.js';
import { canReadTaskFile } from '../tasks/tasks.service.js';
import { FileAsset } from './file-asset.model.js';
import { scanUpload } from './scanner.js';
import { newStorageKey, sniffMime, storage } from './storage.js';

/** @param {any} f */
export function fileView(f) {
  return {
    id: String(f._id),
    purpose: f.purpose,
    studentId: f.studentId ? String(f.studentId) : null,
    filename: f.filename,
    mimeType: f.mimeType,
    sizeBytes: f.sizeBytes,
    status: f.status,
    rejectionReason: f.rejectionReason ?? null,
    scanStatus: f.scanStatus,
    ownerId: String(f.ownerId),
    createdAt: f.createdAt,
  };
}

const cleanName = (name) =>
  String(name)
    .replace(/[\\/\0\r\n]/g, '_')
    .trim()
    .slice(0, 200) || 'document';

/** Clinical staff with the student in scope, or the person who uploaded the file. */
async function canReadFile(tenant, userId, f) {
  if (String(f.ownerId) === String(userId)) return true;
  // Label photos hold product packaging only, so any cafeteria reviewer in the school may open them.
  if (f.purpose === 'cafeteria_label') return tenant.permissions.has('cafeteria.review');
  // Task files are readable by whoever can see a task they are attached to.
  if (f.purpose === 'task_attachment') return canReadTaskFile(tenant, userId, f._id);
  if (!isClinical(tenant)) return false;
  const s = await Student.findOne({ schoolId: tenant.schoolId, _id: f.studentId }).lean();
  return Boolean(s && canAccessStudent(tenant, s));
}

async function loadFile(tenant, userId, fileId) {
  const f = await FileAsset.findOne({ schoolId: tenant.schoolId, _id: fileId });
  if (!f || !(await canReadFile(tenant, userId, f))) throw errors.notFound('File not found.');
  return f;
}

/** Start an upload: records metadata and returns a short-lived URL for the bytes. */
export async function createUpload(tenant, auth, body, req) {
  if (body.purpose === 'cafeteria_label') {
    if (!tenant.permissions.has('cafeteria.review')) throw errors.forbidden();
  } else if (body.purpose === 'task_attachment') {
    if (!tenant.permissions.has('task.manage') && !tenant.permissions.has('task.update_own'))
      throw errors.forbidden();
  } else if (isClinical(tenant)) {
    const s = await Student.findOne({ schoolId: tenant.schoolId, _id: body.studentId }).lean();
    if (!s || !canAccessStudent(tenant, s)) throw errors.notFound('Student not found.');
  } else {
    // Families may attach documents (for example a physician form) to their change requests.
    if (body.purpose !== 'allergy_document') throw errors.forbidden();
    await loadStudentForFamily(tenant, auth.userId, body.studentId, { submit: true });
  }
  const e = env();
  const key = newStorageKey();
  const f = await FileAsset.create({
    schoolId: tenant.schoolId,
    ownerId: auth.userId,
    purpose: body.purpose,
    studentId: body.studentId ?? null,
    filename: cleanName(body.filename),
    mimeType: body.mimeType,
    sizeBytes: body.sizeBytes,
    storageKey: key,
    sensitivity: body.purpose === 'task_attachment' ? 'general' : 'clinical',
    uploadExpiresAt: new Date(Date.now() + e.UPLOAD_URL_TTL_SECONDS * 1000),
  });
  const upload = await (
    await storage()
  ).uploadUrl(key, {
    contentType: body.mimeType,
    sizeBytes: body.sizeBytes,
    expiresIn: e.UPLOAD_URL_TTL_SECONDS,
  });
  await recordAudit({
    action: 'file.upload_started',
    schoolId: tenant.schoolId,
    actorId: auth.userId,
    entity: { type: 'FileAsset', id: f._id },
    metadata: { purpose: body.purpose, mimeType: body.mimeType },
    req,
  });
  return { file: fileView(f), upload: { ...upload, expiresAt: f.uploadExpiresAt } };
}

/** Finish an upload: checks size and file signature, computes the checksum, and marks it ready. */
export async function completeUpload(tenant, auth, fileId, req) {
  const f = await FileAsset.findOne({ schoolId: tenant.schoolId, _id: fileId, ownerId: auth.userId });
  if (!f) throw errors.notFound('File not found.');
  if (f.status !== 'pending_upload')
    throw new ApiError(409, 'FILE_NOT_PENDING', 'This upload is already finished.');
  if (f.uploadExpiresAt < new Date())
    throw new ApiError(410, 'UPLOAD_EXPIRED', 'The upload link expired. Start again.');
  const store = await storage();
  const st = await store.stat(f.storageKey);
  if (!st) throw new ApiError(409, 'FILE_NOT_UPLOADED', 'The file has not been uploaded yet.');
  let reason = null;
  if (st.size !== f.sizeBytes) reason = 'The uploaded size does not match.';
  else if (sniffMime(await store.readHead(f.storageKey, 16)) !== f.mimeType)
    reason = 'The file content does not match its type. Upload a PDF, PNG or JPEG.';
  if (reason) {
    await store.remove(f.storageKey);
    f.set({ status: 'rejected', rejectionReason: reason });
    await f.save();
    throw new ApiError(422, 'FILE_REJECTED', reason);
  }
  // Malware scan. Anything but a clean (or deliberately skipped) result means the file is not accepted.
  const scan = await scanUpload(await store.stream(f.storageKey));
  if (scan.result === 'infected' || scan.result === 'error') {
    await store.remove(f.storageKey);
    const infected = scan.result === 'infected';
    const message = infected
      ? 'This file was blocked by the virus scan.'
      : 'The file could not be checked for viruses. Try again in a few minutes.';
    f.set({ status: 'rejected', rejectionReason: message, scanStatus: infected ? 'infected' : 'pending' });
    await f.save();
    await recordAudit({
      action: infected ? 'file.blocked_by_scan' : 'file.scan_failed',
      schoolId: tenant.schoolId,
      actorId: auth.userId,
      entity: { type: 'FileAsset', id: f._id },
      metadata: { purpose: f.purpose },
      req,
    });
    if (infected) throw new ApiError(422, 'FILE_REJECTED', message);
    throw new ApiError(503, 'FILE_SCAN_UNAVAILABLE', message);
  }
  f.set({
    status: 'ready',
    scanStatus: scan.result,
    sha256: await store.sha256(f.storageKey),
    completedAt: new Date(),
  });
  await f.save();
  await recordAudit({
    action: 'file.uploaded',
    schoolId: tenant.schoolId,
    actorId: auth.userId,
    entity: { type: 'FileAsset', id: f._id },
    metadata: { purpose: f.purpose, sizeBytes: f.sizeBytes },
    req,
  });
  return fileView(f);
}

export async function getFile(tenant, auth, fileId) {
  return fileView(await loadFile(tenant, auth.userId, fileId));
}

/** A download URL valid for DOWNLOAD_URL_TTL_SECONDS. Every issue is audited. */
export async function downloadUrl(tenant, auth, fileId, req) {
  const f = await loadFile(tenant, auth.userId, fileId);
  if (f.status !== 'ready' || !['clean', 'skipped'].includes(f.scanStatus))
    throw new ApiError(409, 'FILE_NOT_READY', 'This file is not available.');
  const ttl = env().DOWNLOAD_URL_TTL_SECONDS;
  const url = await (
    await storage()
  ).downloadUrl(f.storageKey, {
    contentType: f.mimeType,
    filename: f.filename,
    expiresIn: ttl,
  });
  await recordAudit({
    action: 'file.download_issued',
    schoolId: tenant.schoolId,
    actorId: auth.userId,
    entity: { type: 'FileAsset', id: f._id },
    req,
  });
  return { url, expiresAt: new Date(Date.now() + ttl * 1000) };
}

export async function listStudentFiles(tenant, studentId) {
  const files = await FileAsset.find({ schoolId: tenant.schoolId, studentId, status: 'ready' })
    .sort({ createdAt: -1 })
    .limit(200)
    .lean();
  return files.map(fileView);
}

/**
 * Check documents before attaching them to a record: ready, same school and student, and (for families)
 * uploaded by the caller.
 * @param {{ schoolId: any, studentId: any, ids: string[], ownerId?: any, path: string, session?: any }} p
 */
export async function assertAttachable(p) {
  const ids = [...new Set((p.ids ?? []).map(String))];
  if (!ids.length) return [];
  /** @type {Record<string, any>} */
  const filter = { schoolId: p.schoolId, studentId: p.studentId, _id: { $in: ids }, status: 'ready' };
  if (p.ownerId) filter.ownerId = p.ownerId;
  const found = await FileAsset.countDocuments(filter).session(p.session ?? null);
  if (found !== ids.length)
    throw errors.validation([
      { location: 'body', path: p.path, message: 'Attach finished uploads for this student only.' },
    ]);
  return ids;
}

/** Maintenance: remove objects for uploads that were never finished. */
export async function purgeAbandonedUploads(now = new Date()) {
  const stale = await FileAsset.find({
    status: 'pending_upload',
    uploadExpiresAt: { $lt: new Date(now.getTime() - 3600_000) },
  })
    .setOptions({ crossTenant: true })
    .limit(500);
  const store = await storage();
  for (const f of stale) {
    await store.remove(f.storageKey).catch(() => {});
    f.set({ status: 'rejected', rejectionReason: 'Upload not completed in time.' });
    await f.save();
  }
  return stale.length;
}

/**
 * Bytes of a ready label photo, for the AI service. Only `cafeteria_label` files, re-checked
 * against the stored size and type.
 * @returns {Promise<{ mimeType: string, buffer: Buffer, file: any }>}
 */
export async function readLabelImage(tenant, fileId) {
  const f = await FileAsset.findOne({
    schoolId: tenant.schoolId,
    _id: fileId,
    purpose: 'cafeteria_label',
    status: 'ready',
  });
  if (!f)
    throw errors.validation([
      { location: 'body', path: 'imageFileId', message: 'Upload the label photo again.' },
    ]);
  const buffer = await (await storage()).readHead(f.storageKey, f.sizeBytes);
  return { mimeType: f.mimeType, buffer, file: f };
}

/**
 * Retention: cafeteria label photos are deleted LABEL_PHOTO_RETENTION_DAYS after upload. The review keeps
 * the confirmed ingredient text and the decision keeps its snapshot, so no record depends on the photo.
 */
export async function purgeExpiredLabelPhotos(now = new Date()) {
  const cutoff = new Date(now.getTime() - env().LABEL_PHOTO_RETENTION_DAYS * 86_400_000);
  const old = await FileAsset.find({
    purpose: 'cafeteria_label',
    status: 'ready',
    createdAt: { $lt: cutoff },
  })
    .setOptions({ crossTenant: true })
    .limit(500);
  const store = await storage();
  for (const f of old) {
    await store.remove(f.storageKey).catch(() => {});
    f.set({ status: 'purged' });
    await f.save();
  }
  return old.length;
}
