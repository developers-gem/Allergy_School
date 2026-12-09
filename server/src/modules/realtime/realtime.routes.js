// @ts-check
import { schoolParams } from '../../http/route.js';
import { subscribe } from './bus.js';

const HEARTBEAT_MS = 25_000;

/** @param {(def: import('../../http/route.js').RouteDef) => void} route */
export function registerRealtimeRoutes(route) {
  route({
    method: 'get',
    path: '/schools/:schoolId/events',
    access: 'school',
    permission: 'school.read',
    tag: 'Realtime',
    params: schoolParams,
    summary:
      'Server-sent events for the signed-in member in this school (notification, message). Payloads carry ids only; re-fetch on reconnect.',
    handler: ({ req, res, tenant, auth }) =>
      new Promise((resolve) => {
        res.status(200).set({
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-store, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        res.flushHeaders();
        const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        send('ready', { at: new Date().toISOString() });
        const unsubscribe = subscribe(tenant.schoolId, auth.userId, ({ event, data }) => send(event, data));
        const beat = setInterval(() => res.write(': keep-alive\n\n'), HEARTBEAT_MS);
        beat.unref();
        req.on('close', () => {
          clearInterval(beat);
          unsubscribe();
          resolve(undefined);
        });
      }),
  });
}
