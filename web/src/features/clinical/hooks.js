// @ts-check
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api.js';

/** Query keys for clinical data. Every mutation invalidates the whole student scope. */
export const keys = {
  student: (schoolId, studentId) => ['clinical', schoolId, studentId],
  allergies: (schoolId, studentId) => ['clinical', schoolId, studentId, 'allergies'],
  plan: (schoolId, studentId) => ['clinical', schoolId, studentId, 'plan'],
  version: (schoolId, studentId, vid) => ['clinical', schoolId, studentId, 'version', vid],
  history: (schoolId, studentId) => ['clinical', schoolId, studentId, 'history'],
  files: (schoolId, studentId) => ['clinical', schoolId, studentId, 'files'],
  family: (schoolId, studentId) => ['clinical', schoolId, studentId, 'family'],
  queue: (schoolId) => ['clinical', schoolId, 'queue'],
  worklist: (schoolId) => ['clinical', schoolId, 'worklist'],
};

const sp = (schoolId, studentId) => `/schools/${schoolId}/students/${studentId}`;

export const useAllergies = (schoolId, studentId) =>
  useQuery({
    queryKey: keys.allergies(schoolId, studentId),
    queryFn: () => api(`${sp(schoolId, studentId)}/allergies`),
  });

export const usePlan = (schoolId, studentId) =>
  useQuery({
    queryKey: keys.plan(schoolId, studentId),
    queryFn: () => api(`${sp(schoolId, studentId)}/plan`),
  });

/** @param {string} schoolId @param {string} studentId @param {string|null|undefined} vid */
export const usePlanVersion = (schoolId, studentId, vid) =>
  useQuery({
    queryKey: keys.version(schoolId, studentId, vid),
    queryFn: () => api(`${sp(schoolId, studentId)}/plan/versions/${vid}`),
    enabled: Boolean(vid),
  });

export const useStudentHistory = (schoolId, studentId) =>
  useQuery({
    queryKey: keys.history(schoolId, studentId),
    queryFn: () => api(`${sp(schoolId, studentId)}/history`),
  });

/** @param {string} schoolId @param {string} studentId @param {boolean} [enabled] */
export const useStudentFiles = (schoolId, studentId, enabled = true) =>
  useQuery({
    queryKey: keys.files(schoolId, studentId),
    queryFn: () => api(`${sp(schoolId, studentId)}/files`),
    enabled,
  });

export const useFamilyStudent = (schoolId, studentId) =>
  useQuery({
    queryKey: keys.family(schoolId, studentId),
    queryFn: () => api(`/schools/${schoolId}/family/students/${studentId}`),
  });

/** Returns a function that refreshes everything cached for one student (and the school queues). */
export function useRefreshClinical(schoolId, studentId) {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: keys.student(schoolId, studentId) }),
      qc.invalidateQueries({ queryKey: keys.queue(schoolId) }),
      qc.invalidateQueries({ queryKey: keys.worklist(schoolId) }),
    ]);
}

/** Ask for a short-lived download link and open it. The link is never stored. */
export async function openFile(schoolId, fileId) {
  const { url } = await api(`/schools/${schoolId}/files/${fileId}/download-url`, { method: 'POST' });
  window.location.assign(url);
}

/**
 * Upload one file: register it, send the bytes to the signed URL, then ask the API to verify it.
 * @param {string} schoolId
 * @param {{ file: File, purpose: string, studentId?: string }} p
 */
export async function uploadFile(schoolId, { file, purpose, studentId }) {
  const { file: meta, upload } = await api(`/schools/${schoolId}/files`, {
    method: 'POST',
    body: { purpose, studentId, filename: file.name, mimeType: file.type, sizeBytes: file.size },
  });
  const res = await fetch(upload.url, { method: upload.method, headers: upload.headers, body: file });
  if (!res.ok) throw new Error('The file could not be sent. Check your connection and try again.');
  return api(`/schools/${schoolId}/files/${meta.id}/complete`, { method: 'POST' });
}
