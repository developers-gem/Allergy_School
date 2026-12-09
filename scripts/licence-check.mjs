#!/usr/bin/env node
// Licence check for what ships: production npm packages (server and web) and the mobile app's
// non-dev pub packages. Fails on any licence outside the allow-list, or one that cannot be identified.
// Usage: node scripts/licence-check.mjs [--skip-pub]
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const ALLOWED = new Set([
  'MIT',
  'MIT-0',
  'ISC',
  'BSD-2-Clause',
  'BSD-3-Clause',
  '0BSD',
  'Apache-2.0',
  'OFL-1.1', // fonts (IBM Plex)
  'Unlicense',
  'CC0-1.0',
  'BlueOak-1.0.0',
  'Python-2.0',
]);
const root = new URL('..', import.meta.url).pathname;
const problems = [];
const summary = {};
const count = (k) => (summary[k] = (summary[k] ?? 0) + 1);

/** "(MIT OR Apache-2.0)" passes when any alternative is allowed; "A AND B" needs both. */
function allowedExpression(expr) {
  const e = String(expr).replace(/[()]/g, '').trim();
  if (/ OR /i.test(e)) return e.split(/ OR /i).some((x) => allowedExpression(x));
  if (/ AND /i.test(e)) return e.split(/ AND /i).every((x) => allowedExpression(x));
  return ALLOWED.has(e);
}

// ---- npm (production dependencies of every workspace) ----
const npmPackages = JSON.parse(
  execFileSync('npm', ['query', '.prod'], { cwd: root, encoding: 'utf8', maxBuffer: 64e6 }),
);
for (const p of npmPackages) {
  if (p.private) continue; // this repository's own workspaces
  const lic = typeof p.license === 'string' ? p.license : (p.license?.type ?? p.licenses?.[0]?.type);
  count(`npm ${lic ?? 'UNKNOWN'}`);
  if (!lic || !allowedExpression(lic))
    problems.push(`npm ${p.name}@${p.version}: ${lic ?? 'no licence field'}`);
}

// ---- pub (mobile app, runtime dependencies only) ----
const skipPub = process.argv.includes('--skip-pub');
const dart = process.env.DART ?? 'dart';
if (!skipPub) {
  const deps = JSON.parse(
    execFileSync(dart, ['pub', 'deps', '--json'], { cwd: join(root, 'mobile'), encoding: 'utf8' }),
  );
  const byName = new Map(deps.packages.map((p) => [p.name, p]));
  const rootPkg = deps.packages.find((p) => p.kind === 'root');
  const seen = new Set();
  const queue = [...rootPkg.directDependencies];
  while (queue.length) {
    const name = queue.shift();
    if (seen.has(name)) continue;
    seen.add(name);
    queue.push(...(byName.get(name)?.dependencies ?? []));
  }
  const cache = process.env.PUB_CACHE ?? join(homedir(), '.pub-cache');
  for (const name of seen) {
    const p = byName.get(name);
    if (!p) continue;
    if (p.source === 'sdk') {
      count('pub BSD-3-Clause (Flutter SDK)');
      continue;
    }
    const dir = join(cache, 'hosted', 'pub.dev', `${p.name}-${p.version}`);
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- paths inside this repository or the local pub cache
    const file = existsSync(dir) ? readdirSync(dir).find((f) => /^LICEN[CS]E/i.test(f)) : null;
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- paths inside this repository or the local pub cache
    const text = file ? readFileSync(join(dir, file), 'utf8') : '';
    const lic = classify(text);
    count(`pub ${lic}`);
    if (!ALLOWED.has(lic))
      problems.push(`pub ${p.name}@${p.version}: ${file ? lic : 'no LICENSE file found'}`);
  }
}

/** Identify common licence texts. Anything else is UNKNOWN and needs a person to look. */
function classify(text) {
  const t = text.replace(/\s+/g, ' ');
  if (/Apache License,? Version 2\.0/i.test(t)) return 'Apache-2.0';
  if (/Permission is hereby granted, free of charge/i.test(t)) return 'MIT';
  if (/Redistribution and use in source and binary forms/i.test(t))
    return /Neither the name|names of its contributors/i.test(t) ? 'BSD-3-Clause' : 'BSD-2-Clause';
  if (/Permission to use, copy, modify, and\/or distribute this software/i.test(t)) return 'ISC';
  if (/SIL OPEN FONT LICENSE/i.test(t)) return 'OFL-1.1';
  return 'UNKNOWN';
}

for (const [k, v] of Object.entries(summary).sort()) console.log(`${String(v).padStart(4)}  ${k}`);
if (skipPub) console.log('      (pub packages skipped)');
if (problems.length) {
  console.error(`\nLicences needing review (${problems.length}):\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log('\nAll shipped dependencies use allowed licences.');
