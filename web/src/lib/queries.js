// @ts-check
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api.js';

/** Memberships of the signed-in user (schools, roles and permissions). */
export const useMemberships = (enabled = true) =>
  useQuery({ queryKey: ['me', 'memberships'], queryFn: () => api('/me/memberships'), enabled });

/**
 * List endpoint returning { data, meta }.
 * @param {any[]} key @param {string} path @param {Record<string, any>} [query] @param {{ enabled?: boolean }} [opts]
 */
export const usePaged = (key, path, query = {}, opts = {}) =>
  useQuery({
    queryKey: [...key, query],
    queryFn: () => api(path, { query, raw: true }),
    placeholderData: (prev) => prev,
    enabled: opts.enabled ?? true,
  });

/** @param {any[]} key @param {string} path @param {{ enabled?: boolean }} [opts] */
export const useApi = (key, path, opts = {}) =>
  useQuery({ queryKey: key, queryFn: () => api(path), enabled: opts.enabled ?? true });

/**
 * Mutation that invalidates the given query keys on success.
 * @param {(vars: any) => Promise<any>} fn @param {any[][]} invalidate
 */
export function useApiMutation(fn, invalidate = []) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => Promise.all(invalidate.map((queryKey) => qc.invalidateQueries({ queryKey }))),
  });
}
