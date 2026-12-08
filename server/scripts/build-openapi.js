// Generates docs/api/openapi.json from the route registry (the API "build" artifact). No database needed.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.js';

const out = resolve(dirname(fileURLToPath(import.meta.url)), '../../docs/api/openapi.json');
const app = createApp();
const doc = app.locals.openapi;
await mkdir(dirname(out), { recursive: true });
await writeFile(out, `${JSON.stringify(doc, null, 2)}\n`);
const ops = Object.values(doc.paths).reduce((n, item) => n + Object.keys(item).length, 0);
console.log(`OpenAPI ${doc.openapi}: ${Object.keys(doc.paths).length} paths, ${ops} operations -> ${out}`);
