import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  api,
  hasAccessToken,
  onSessionChange,
  refreshSession,
  setSession,
  signOut,
} from '../api.js';

const json = (status, body) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

describe('api client', () => {
  let fetchMock;
  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    setSession(null);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('sends the CSRF header, bearer token and query string, and unwraps data', async () => {
    setSession({ accessToken: 'tok-1' });
    fetchMock.mockResolvedValueOnce(json(200, { data: { ok: true } }));
    const r = await api('/me', { query: { q: 'ada', empty: '', none: undefined, page: 2 } });
    expect(r).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/v1/me?q=ada&page=2');
    expect(init.headers['X-Requested-With']).toBe('XMLHttpRequest');
    expect(init.headers.Authorization).toBe('Bearer tok-1');
    expect(init.credentials).toBe('same-origin');
  });

  it('returns the full envelope with raw', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { data: [1], meta: { total: 1 } }));
    expect(await api('/x', { raw: true })).toEqual({ data: [1], meta: { total: 1 } });
  });

  it('maps the error envelope to ApiError with field errors', async () => {
    fetchMock.mockResolvedValueOnce(
      json(422, {
        error: {
          code: 'VALIDATION_FAILED',
          message: 'Invalid',
          requestId: 'req-1',
          details: [{ location: 'body', path: 'firstName', message: 'Required.' }],
        },
      }),
    );
    const err = await api('/x', { method: 'POST', body: {} }).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 422, code: 'VALIDATION_FAILED', requestId: 'req-1' });
    expect(err.fieldErrors).toEqual({ firstName: 'Required.' });
  });

  it('maps a non-JSON server failure to a generic error', async () => {
    fetchMock.mockResolvedValueOnce(new Response('<html>', { status: 502 }));
    const err = await api('/x').catch((e) => e);
    expect(err).toMatchObject({ status: 502, code: 'INTERNAL' });
  });

  it('refreshes once on 401 and retries with the new token', async () => {
    setSession({ accessToken: 'old' });
    fetchMock
      .mockResolvedValueOnce(json(401, { error: { code: 'UNAUTHENTICATED', message: 'expired' } }))
      .mockResolvedValueOnce(json(200, { data: { accessToken: 'new', user: { id: 'u1' } } }))
      .mockResolvedValueOnce(json(200, { data: 'ok' }));
    expect(await api('/me')).toBe('ok');
    expect(fetchMock.mock.calls[1][0]).toBe('/api/v1/auth/refresh');
    expect(fetchMock.mock.calls[2][1].headers.Authorization).toBe('Bearer new');
  });

  it('signs out when the refresh fails', async () => {
    setSession({ accessToken: 'old' });
    const seen = [];
    const off = onSessionChange((s) => seen.push(s));
    fetchMock
      .mockResolvedValueOnce(json(401, { error: { code: 'UNAUTHENTICATED', message: 'expired' } }))
      .mockResolvedValueOnce(json(401, { error: { code: 'UNAUTHENTICATED', message: 'no cookie' } }));
    const err = await api('/me').catch((e) => e);
    off();
    expect(err).toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
    expect(hasAccessToken()).toBe(false);
    expect(seen).toContain(null);
  });

  it('shares one refresh request between concurrent callers', async () => {
    let resolve;
    fetchMock.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    const a = refreshSession();
    const b = refreshSession();
    resolve(json(200, { data: { accessToken: 't' } }));
    expect(await a).toEqual({ accessToken: 't' });
    expect(await b).toEqual({ accessToken: 't' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not refresh on 401 from auth endpoints', async () => {
    setSession({ accessToken: 'old' });
    fetchMock.mockResolvedValueOnce(json(401, { error: { code: 'INVALID_CREDENTIALS', message: 'no' } }));
    await expect(api('/auth/login', { method: 'POST', body: {} })).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('signs out locally even when the server rejects logout', async () => {
    setSession({ accessToken: 'old' });
    fetchMock.mockResolvedValueOnce(json(401, { error: { code: 'UNAUTHENTICATED', message: 'gone' } }));
    await signOut();
    expect(hasAccessToken()).toBe(false);
  });
});
