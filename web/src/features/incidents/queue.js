// @ts-check
/**
 * Emergency steps are sent the moment they are tapped. If the network drops, they wait here and
 * are re-sent with the same clientEventId (the server records each id once), so a step is never
 * lost or doubled. A step that had to wait carries the time it was tapped. Kept in memory only:
 * clinical data is not written to the device.
 */

/** @typedef {{ clientEventId: string, body: Record<string, any>, tappedAt: string, attempts: number }} Pending */

/** A failure worth retrying: no response at all, or a server-side error. */
export function isRetryable(err) {
  const status = /** @type {any} */ (err)?.status;
  return status === undefined || status === 0 || status >= 500 || status === 408 || status === 429;
}

/** The request body for a pending step (server time on the first try, tap time on retries). */
export function requestBody(item) {
  return {
    ...item.body,
    clientEventId: item.clientEventId,
    ...(item.attempts > 0 ? { occurredAt: item.tappedAt } : {}),
  };
}

/**
 * Try to send every pending step once, in order. Returns what is still pending and what failed
 * for good (an error the person must see).
 * @param {Pending[]} pending
 * @param {(body: Record<string, any>) => Promise<any>} send
 */
export async function flushQueue(pending, send) {
  /** @type {Pending[]} */
  const still = [];
  /** @type {{ item: Pending, error: any }[]} */
  const failed = [];
  for (const item of pending) {
    try {
      await send(requestBody(item));
    } catch (error) {
      if (isRetryable(error)) still.push({ ...item, attempts: item.attempts + 1 });
      else failed.push({ item, error });
    }
  }
  return { pending: still, failed };
}

/** @returns {Pending} */
export function newPending(body, now = new Date(), uuid = () => crypto.randomUUID()) {
  return { clientEventId: uuid(), body, tappedAt: now.toISOString(), attempts: 0 };
}
