// @ts-check
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api.js';

/** @param {string} schoolId */
export const useRoles = (schoolId) =>
  useQuery({ queryKey: ['roles', schoolId], queryFn: () => api(`/schools/${schoolId}/roles`) });
/** @param {string} schoolId @param {'classrooms'|'groups'|'departments'} kind @param {boolean} [enabled] */
export const useStructure = (schoolId, kind, enabled = true) =>
  useQuery({ queryKey: [kind, schoolId], queryFn: () => api(`/schools/${schoolId}/${kind}`), enabled });
