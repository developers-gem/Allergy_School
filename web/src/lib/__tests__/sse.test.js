import { describe, expect, it } from 'vitest';
import { parseSseBlock } from '../api.js';

describe('parseSseBlock', () => {
  it('reads the event name and JSON data', () => {
    expect(parseSseBlock('event: message\ndata: {"threadId":"t1"}')).toEqual({
      event: 'message',
      data: { threadId: 't1' },
    });
    expect(parseSseBlock('event: ready\ndata: {}')).toEqual({ event: 'ready', data: {} });
  });
  it('ignores heartbeats and tolerates bad data', () => {
    expect(parseSseBlock(': heartbeat')).toBeNull();
    expect(parseSseBlock('event: notification\ndata: not-json')).toEqual({
      event: 'notification',
      data: null,
    });
  });
});
