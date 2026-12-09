// @ts-check
import mongoose from 'mongoose';
import { FILE_MIME_TYPES, FILE_PURPOSES, FILE_PURPOSES_WITHOUT_STUDENT } from '@allergy-school/shared';
import { createSchema, defineModel } from '../../db/base-schema.js';
import { tenantScoped } from '../../db/plugins/tenant-scoped.js';
import { softDelete } from '../../db/plugins/soft-delete.js';

/** Metadata for a stored object. The bytes live in object storage under a random `storageKey`. */
const fileSchema = createSchema(
  {
    ownerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    purpose: { type: String, enum: FILE_PURPOSES, required: true },
    /** Required for student documents; label photos and task attachments are not linked to a student. */
    studentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Student',
      default: null,
      required: [
        function () {
          return !FILE_PURPOSES_WITHOUT_STUDENT.includes(/** @type {any} */ (this).purpose);
        },
        'A student is required.',
      ],
    },
    filename: { type: String, required: true, trim: true, maxlength: 200 },
    mimeType: { type: String, enum: FILE_MIME_TYPES, required: true },
    sizeBytes: { type: Number, required: true, min: 1 },
    sha256: { type: String, default: null },
    storageKey: { type: String, required: true, immutable: true },
    /** purged: the bytes were deleted under the retention policy; the record stays for the audit trail. */
    status: {
      type: String,
      enum: ['pending_upload', 'ready', 'rejected', 'purged'],
      default: 'pending_upload',
    },
    rejectionReason: { type: String, default: null },
    /** skipped: no scanner configured (FILE_SCAN_PROVIDER=none). Only clean or skipped files are served. */
    scanStatus: { type: String, enum: ['pending', 'clean', 'infected', 'skipped'], default: 'skipped' },
    sensitivity: { type: String, enum: ['clinical', 'general'], default: 'clinical' },
    uploadExpiresAt: { type: Date, required: true },
    completedAt: { type: Date, default: null },
  },
  { hidden: ['storageKey', 'deletedBy'] },
);
fileSchema.plugin(tenantScoped);
fileSchema.plugin(softDelete);
fileSchema.index({ storageKey: 1 }, { unique: true });
fileSchema.index({ schoolId: 1, studentId: 1, createdAt: -1 });
fileSchema.index({ status: 1, uploadExpiresAt: 1 });
// Label-photo retention (purgeExpiredLabelPhotos): oldest ready photos of one purpose.
fileSchema.index({ purpose: 1, status: 1, createdAt: 1 });

export const FileAsset = defineModel('FileAsset', fileSchema);
