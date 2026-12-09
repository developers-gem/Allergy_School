import { describe, expect, it } from 'vitest';
import { flushQueue, isRetryable, newPending, requestBody } from '../queue.js';

const at = new Date('2026-12-09T12:05:00Z');
let n = 0;
const uuid = () => `00000000-0000-4000-8000-00000000000${(n += 1)}`;

describe('emergency step queue', () => {
  it('sends with server time first and the tap time on retries, with the same id', async () => {
    const item = newPending({ type: 'emergency_services_called' }, at, uuid);
    expect(requestBody(item)).toEqual({
      type: 'emergency_services_called',
      clientEventId: item.clientEventId,
    });
    const sent = [];
    let online = false;
    const send = async (body) => {
      sent.push(body);
      if (!online) throw new TypeError('Failed to fetch');
    };
    const first = await flushQueue([item], send);
    expect(first.pending).toHaveLength(1);
    expect(first.failed).toEqual([]);
    online = true;
    const second = await flushQueue(first.pending, send);
    expect(second.pending).toEqual([]);
    expect(sent[1]).toEqual({
      type: 'emergency_services_called',
      clientEventId: item.clientEventId,
      occurredAt: '2026-12-09T12:05:00.000Z',
    });
  });

  it('keeps server errors for retry and reports request errors once', async () => {
    expect(isRetryable(new TypeError('offline'))).toBe(true);
    expect(isRetryable({ status: 503 })).toBe(true);
    expect(isRetryable({ status: 422 })).toBe(false);
    const a = newPending({ type: 'note', text: 'a' }, at, uuid);
    const b = newPending({ type: 'handover' }, at, uuid);
    const result = await flushQueue([a, b], async (body) => {
      if (body.type === 'handover') throw Object.assign(new Error('Say who took over.'), { status: 422 });
      throw Object.assign(new Error('busy'), { status: 503 });
    });
    expect(result.pending.map((p) => p.clientEventId)).toEqual([a.clientEventId]);
    expect(result.failed.map((f) => f.error.message)).toEqual(['Say who took over.']);
  });
});
