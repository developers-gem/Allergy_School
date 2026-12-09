// @ts-check
import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { streamEvents } from './api.js';

/** Query keys refreshed by live events. */
export const liveKeys = {
  notifications: (schoolId) => ['notifications', schoolId],
  messages: (schoolId) => ['messages', schoolId],
  incidents: (schoolId) => ['incidents', schoolId],
};

/**
 * Keep notifications, messages and incidents fresh while a school is open. The stream only says that
 * something changed; data is refetched through the API. Reconnects with backoff; if the browser
 * cannot stream, the screens still refresh on navigation and focus.
 * @param {string} schoolId
 */
export function useLiveUpdates(schoolId) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!schoolId || typeof fetch !== 'function' || typeof TextDecoder === 'undefined') return undefined;
    const controller = new AbortController();
    let delay = 2000;
    const onEvent = (event) => {
      delay = 2000;
      if (event === 'notification') qc.invalidateQueries({ queryKey: liveKeys.notifications(schoolId) });
      if (event === 'message') qc.invalidateQueries({ queryKey: liveKeys.messages(schoolId) });
      if (event === 'incident') qc.invalidateQueries({ queryKey: liveKeys.incidents(schoolId) });
    };
    (async () => {
      while (!controller.signal.aborted) {
        try {
          await streamEvents(`/schools/${schoolId}/events`, onEvent, controller.signal);
        } catch (err) {
          const code = /** @type {any} */ (err)?.code;
          if (controller.signal.aborted || code === 'STREAM_UNSUPPORTED') return;
          if (/** @type {any} */ (err)?.status === 403 || /** @type {any} */ (err)?.status === 404) return;
        }
        if (controller.signal.aborted) return;
        await new Promise((r) => setTimeout(r, delay));
        delay = Math.min(delay * 2, 30000);
      }
    })();
    return () => controller.abort();
  }, [qc, schoolId]);
}
