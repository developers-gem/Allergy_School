/**
 * A short load test of the read paths staff use most, against a running API with seed data
 * (for example `node server/scripts/e2e-api.js`). Development only: it signs in with a fictional
 * seed account. Usage:
 *   LOAD_API=http://localhost:4100/api/v1 LOAD_PASSWORD=... node server/scripts/load-test.js
 * Optional: LOAD_SECONDS (default 15), LOAD_CONNECTIONS (default 20), LOAD_EMAIL.
 */
import autocannon from 'autocannon';

const base = process.env.LOAD_API ?? 'http://localhost:4100/api/v1';
const seconds = Number(process.env.LOAD_SECONDS ?? 15);
const connections = Number(process.env.LOAD_CONNECTIONS ?? 20);
const email = process.env.LOAD_EMAIL ?? 'teacher@example.test';
const password = process.env.LOAD_PASSWORD;
if (!password) throw new Error('Set LOAD_PASSWORD to the seed password');

async function call(path, init = {}) {
  const res = await fetch(`${base}${path}`, init);
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return (await res.json()).data;
}

const session = await call('/auth/login', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Client': 'android' },
  body: JSON.stringify({ email, password, deviceLabel: 'Load test' }),
});
const headers = { Authorization: `Bearer ${session.accessToken}`, 'X-Client': 'android' };
const me = await call('/me', { headers });
const schoolId = me.memberships[0].school.id;
const students = await call(`/schools/${schoolId}/students?limit=25`, { headers });
const studentId = students[0].id;

const targets = [
  ['GET /me', '/me'],
  ['GET students (page of 25)', `/schools/${schoolId}/students?limit=25`],
  ['GET student', `/schools/${schoolId}/students/${studentId}`],
  ['GET student allergies', `/schools/${schoolId}/students/${studentId}/allergies`],
  ['GET notifications', `/schools/${schoolId}/notifications`],
];

console.log(`Load test: ${connections} connections, ${seconds}s per route, as ${email}\n`);
console.log('| Route | Requests/s (avg) | p50 ms | p97.5 ms | p99 ms | Non-2xx | Errors |');
console.log('| --- | ---: | ---: | ---: | ---: | ---: | ---: |');
let failed = false;
for (const [label, path] of targets) {
  const r = await autocannon({ url: `${base}${path}`, headers, connections, duration: seconds });
  failed ||= r.non2xx > 0 || r.errors > 0;
  console.log(
    `| ${label} | ${r.requests.average.toFixed(0)} | ${r.latency.p50} | ${r.latency.p97_5} | ${r.latency.p99} | ${r.non2xx} | ${r.errors} |`,
  );
}
await fetch(`${base}/auth/logout`, { method: 'POST', headers });
if (failed) process.exitCode = 1;
