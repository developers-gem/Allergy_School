// @ts-check
/**
 * API client.
 * - The access token lives only in memory (never localStorage), so a page reload restores the session
 *   through the httpOnly refresh cookie.
 * - Refreshes are single-flight within a tab and serialized across tabs with the Web Locks API.
 *   The server treats a reused refresh token as theft and ends the session, so two tabs must never
 *   rotate the same cookie concurrently.
 * - Every error becomes an ApiError carrying the server's code, message, field details and request id.
 */

export const API_BASE = '/api/v1';

export class ApiError extends Error {
  /**
   * @param {number} status
   * @param {string} code
   * @param {string} message
   * @param {any[]} [details]
   * @param {string} [requestId]
   */
  constructor(status, code, message, details = [], requestId = '') {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = Array.isArray(details) ? details : [];
    this.requestId = requestId;
  }
  /** Field errors keyed by body path, e.g. { firstName: 'Required.' } */
  get fieldErrors() {
    /** @type {Record<string, string>} */
    const out = {};
    for (const d of this.details) if (d?.path && !out[d.path]) out[d.path] = d.message;
    return out;
  }
}

/** @type {string | null} */
let accessToken = null;
/** @type {Promise<any> | null} */
let refreshing = null;
/** @type {Set<(session: any) => void>} */
const listeners = new Set();

/** Subscribe to session changes (signed in with a payload, or null when signed out). */
export function onSessionChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function emit(session) {
  for (const fn of listeners) fn(session);
}

/** @param {{ accessToken: string } | null} session */
export function setSession(session) {
  accessToken = session?.accessToken ?? null;
  emit(session);
}
export const hasAccessToken = () => accessToken !== null;

const CSRF_HEADERS = { 'X-Requested-With': 'XMLHttpRequest' };

async function parse(res) {
  if (res.status === 204) return null;
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function toError(res, body) {
  const e = body?.error;
  if (e) return new ApiError(res.status, e.code, e.message, e.details, e.requestId);
  return new ApiError(
    res.status,
    res.status >= 500 ? 'INTERNAL' : 'HTTP_ERROR',
    'Something went wrong. Please try again.',
    [],
    res.headers.get('x-request-id') ?? '',
  );
}

async function doRefresh() {
  const run = async () => {
    const res = await fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...CSRF_HEADERS },
      body: '{}',
    });
    const body = await parse(res);
    if (!res.ok) return null;
    return body?.data ?? null;
  };
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  return locks ? locks.request('allergy-school-refresh', run) : run();
}

/**
 * Restore or renew the session using the refresh cookie. Concurrent callers share one request.
 * @returns {Promise<any | null>} the session payload, or null when signed out
 */
export function refreshSession() {
  if (!refreshing) {
    refreshing = doRefresh()
      .then((session) => {
        setSession(session);
        return session;
      })
      .catch(() => {
        setSession(null);
        return null;
      })
      .finally(() => {
        refreshing = null;
      });
  }
  return refreshing;
}

/**
 * @param {string} path path under /api/v1, e.g. `/me`
 * @param {{ method?: string, body?: any, query?: Record<string, any>, signal?: AbortSignal, raw?: boolean }} [opts]
 *   raw: return the full envelope ({ data, meta }) instead of `data`
 */
export async function api(path, opts = {}) {
  const method = (opts.method ?? 'GET').toUpperCase();
  const qs = opts.query
    ? new URLSearchParams(
        Object.entries(opts.query)
          .filter(([, v]) => v !== undefined && v !== null && v !== '')
          .map(([k, v]) => [k, String(v)]),
      ).toString()
    : '';
  const url = `${API_BASE}${path}${qs ? `?${qs}` : ''}`;

  const send = () => {
    /** @type {Record<string, string>} */
    const headers = { Accept: 'application/json', ...CSRF_HEADERS };
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
    return fetch(url, {
      method,
      headers,
      credentials: 'same-origin',
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: opts.signal,
    });
  };

  let res = await send();
  if (res.status === 401 && accessToken && !path.startsWith('/auth/')) {
    // Expired or revoked access token: renew once (shared with other in-flight requests), then retry.
    const session = await refreshSession();
    if (!session) throw new ApiError(401, 'UNAUTHENTICATED', 'Your session has ended. Please sign in again.');
    res = await send();
  }
  const body = await parse(res);
  if (!res.ok) throw toError(res, body);
  return opts.raw ? body : body?.data;
}

/** Sign out this session (server revokes the refresh token family; cookie is cleared). */
export async function signOut() {
  try {
    await api('/auth/logout', { method: 'POST', body: {} });
  } catch {
    // The session may already be revoked server-side (e.g. after "sign out everywhere"); sign out locally anyway.
  } finally {
    setSession(null);
  }
}
