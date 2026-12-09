// @ts-check
/**
 * Sign-out hygiene for the PWA (docs/phase-1/04-security-privacy.md §10.8):
 * - delete every Cache Storage cache except the service worker's app-shell precache (the worker caches
 *   nothing else, but a cache left by an older build or a browser extension must not survive sign-out);
 * - tell other open tabs, which then sign out locally and drop their in-memory data.
 */
const CHANNEL = 'allergy-school-session';
const SHELL_CACHE = /^workbox-precache/;

export async function clearPrivateCaches() {
  if (typeof caches === 'undefined') return [];
  const names = await caches.keys();
  const doomed = names.filter((n) => !SHELL_CACHE.test(n));
  await Promise.all(doomed.map((n) => caches.delete(n)));
  return doomed;
}

/** @returns {BroadcastChannel | null} */
function channel() {
  return typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL);
}

export function broadcastSignedOut() {
  const c = channel();
  c?.postMessage({ type: 'signed-out' });
  c?.close();
}

/** @param {() => void} onSignedOut @returns {() => void} unsubscribe */
export function onSignedOutElsewhere(onSignedOut) {
  const c = channel();
  if (!c) return () => {};
  c.onmessage = (e) => {
    if (e.data?.type === 'signed-out') onSignedOut();
  };
  return () => c.close();
}
