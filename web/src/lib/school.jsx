import { createContext, useContext } from 'react';

/**
 * The school currently open, with the signed-in member's effective permissions there.
 * Navigation and actions are shaped by these permissions; the API enforces them independently.
 * @typedef {{ id: string, name: string, timezone: string, status: string, myRoles: string[], myPermissions: string[], settings?: { aiEnabled?: boolean } }} SchoolInfo
 */
export const SchoolContext = createContext(
  /** @type {null | { school: SchoolInfo, can: (...perms: string[]) => boolean, base: string }} */ (null),
);

export function useSchool() {
  const ctx = useContext(SchoolContext);
  if (!ctx) throw new Error('useSchool must be used inside a school route');
  return ctx;
}

/** @param {string[]} permissions */
export function makeCan(permissions) {
  const set = new Set(permissions);
  return (...perms) => perms.every((p) => set.has(p));
}
