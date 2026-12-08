// @ts-check
import { PERMISSIONS } from '@allergy-school/shared';
import { createSchema, defineModel } from '../../db/base-schema.js';

/** Read-only mirror of the code-defined permission catalog, synced at boot (for reporting and joins). */
const permissionSchema = createSchema({
  key: { type: String, required: true, unique: true },
  module: { type: String, required: true },
  description: { type: String, required: true },
  sensitive: { type: Boolean, default: false },
});

export const Permission = defineModel('Permission', permissionSchema);

export async function syncPermissionCatalog() {
  await Permission.bulkWrite(
    PERMISSIONS.map((p) => ({
      updateOne: {
        filter: { key: p.key },
        update: { $set: { module: p.module, description: p.description, sensitive: Boolean(p.sensitive) } },
        upsert: true,
      },
    })),
  );
  await Permission.deleteMany({ key: { $nin: PERMISSIONS.map((p) => p.key) } });
}
