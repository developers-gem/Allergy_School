import { afterEach, describe, expect, it, vi } from 'vitest';
import { broadcastSignedOut, clearPrivateCaches, onSignedOutElsewhere } from '../session-sync.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('sign-out hygiene', () => {
  it('deletes every cache except the app-shell precache', async () => {
    const deleted = [];
    vi.stubGlobal('caches', {
      keys: async () => ['workbox-precache-v2-https://app.example/', 'api-data', 'images'],
      delete: async (n) => deleted.push(n),
    });
    expect(await clearPrivateCaches()).toEqual(['api-data', 'images']);
    expect(deleted).toEqual(['api-data', 'images']);
  });

  it('tells other tabs, which sign out', async () => {
    const seen = vi.fn();
    const off = onSignedOutElsewhere(seen);
    broadcastSignedOut();
    await vi.waitFor(() => expect(seen).toHaveBeenCalledTimes(1));
    off();
  });
});
