import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { resetEnvCache } from '../src/config/env.js';
import { AiRequest } from '../src/modules/ai/ai-request.model.js';
import { runAi } from '../src/modules/ai/ai.service.js';
import * as extraction from '../src/modules/ai/prompts/ingredient-extraction.js';
import { setMockResponder } from '../src/modules/ai/providers/mock.js';
import { generateStructured as openaiGenerate } from '../src/modules/ai/providers/openai.js';
import { redactIdentifiers } from '../src/modules/ai/redact.js';
import { createSchool } from './helpers.js';

const valid = {
  productName: 'Fictional Bar',
  ingredients: 'Oats, peanuts, honey',
  allergenStatement: 'Contains peanuts.',
  readable: true,
  warnings: [],
  possibleAllergens: [{ allergen: 'Peanut', evidence: 'peanuts', kind: 'ingredient' }],
};
const ctx = { allergenTerms: ['Peanut'], text: 'Oats, peanuts, honey', image: null, isPasted: true };

function withEnv(vars) {
  const prev = {};
  for (const [k, v] of Object.entries(vars)) {
    prev[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  resetEnvCache();
  return () => {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    resetEnvCache();
  };
}

let restore = () => {};
afterEach(() => {
  setMockResponder(null);
  restore();
  restore = () => {};
});

async function run(responder, school) {
  if (responder) setMockResponder(responder);
  const s = school ?? (await createSchool());
  return runAi({
    prompt: extraction,
    school: s,
    ctx,
    meta: ctx,
    subject: { type: 'IngredientLabel', id: s._id },
  });
}

describe('AI gateway: validation and rejection', () => {
  it('accepts schema-valid output and records metadata without any text', async () => {
    const out = await run(() => ({ model: 'mock-1', rawText: JSON.stringify(valid) }));
    expect(out.status).toBe('succeeded');
    expect(out.output.possibleAllergens).toHaveLength(1);
    expect(out.output.warnings.join(' ')).toMatch(/original label/i);
    const [row] = await AiRequest.find().setOptions({ crossTenant: true }).lean();
    expect(row).toMatchObject({ status: 'succeeded', provider: 'mock', promptVersion: extraction.version });
    expect(row.inputHash).toMatch(/^[a-f0-9]{64}$/);
    const stored = JSON.stringify(row);
    expect(stored).not.toMatch(/peanut|oats|honey/i);
  });

  it('rejects malformed JSON', async () => {
    const out = await run(() => ({ model: 'm', rawText: '{"productName": "x", ' }));
    expect(out).toMatchObject({ status: 'rejected_validation', output: null });
    expect(out.aiRun.errorCode).toBe('AI_OUTPUT_MALFORMED');
    expect((await AiRequest.findOne().setOptions({ crossTenant: true }).lean()).errorCode).toBe(
      'AI_OUTPUT_MALFORMED',
    );
  });

  it('rejects oversized output before parsing', async () => {
    restore = withEnv({ AI_MAX_OUTPUT_BYTES: '1024' });
    const big = { ...valid, ingredients: 'x'.repeat(5000) };
    const out = await run(() => ({ model: 'm', rawText: JSON.stringify(big) }));
    expect(out.status).toBe('rejected_validation');
    expect(out.aiRun.errorCode).toBe('AI_OUTPUT_TOO_LARGE');
  });

  it('rejects off-schema output (extra fields, wrong types, unknown kinds, decisions)', async () => {
    for (const bad of [
      { ...valid, severity: 'high' },
      { ...valid, decision: 'no_allergen_identified' },
      { ...valid, readable: 'yes' },
      { ...valid, possibleAllergens: [{ allergen: 'Peanut', evidence: 'x', kind: 'diagnosis' }] },
      { productName: 'only' },
    ]) {
      const out = await run(() => ({ model: 'm', rawText: JSON.stringify(bad) }));
      expect(out.status).toBe('rejected_validation');
      expect(out.aiRun.errorCode).toBe('AI_OUTPUT_INVALID');
    }
  });

  it('drops suggestions for allergens that were not asked about', async () => {
    const extra = {
      ...valid,
      possibleAllergens: [
        ...valid.possibleAllergens,
        { allergen: 'Mustard', evidence: 'x', kind: 'ingredient' },
      ],
    };
    const out = await run(() => ({ model: 'm', rawText: JSON.stringify(extra) }));
    expect(out.output.possibleAllergens.map((p) => p.allergen)).toEqual(['Peanut']);
    expect(out.output.warnings.join(' ')).toMatch(/not asked about/);
  });

  it('records refusals', async () => {
    const out = await run(() => ({ model: 'm', rawText: '', refused: true }));
    expect(out.status).toBe('refused');
    expect(out.aiRun.errorCode).toBe('AI_REFUSED');
  });

  it('retries a transient provider error once, then gives up', async () => {
    let calls = 0;
    const out = await run(() => {
      calls += 1;
      throw Object.assign(new Error('busy'), { code: 'AI_RATE_LIMITED', transient: true });
    });
    expect(calls).toBe(2);
    expect(out.status).toBe('failed');
    expect(out.aiRun.errorCode).toBe('AI_RATE_LIMITED');
    expect((await AiRequest.findOne().setOptions({ crossTenant: true }).lean()).attempts).toBe(2);

    calls = 0;
    const ok = await run(() => {
      calls += 1;
      if (calls === 1) throw Object.assign(new Error('busy'), { code: 'AI_PROVIDER_ERROR', transient: true });
      return { model: 'm', rawText: JSON.stringify(valid) };
    });
    expect(ok.status).toBe('succeeded');
  });

  it('times out slow providers', async () => {
    restore = withEnv({ AI_TIMEOUT_MS: '50' });
    const out = await run(() => new Promise(() => {}));
    expect(out.status).toBe('failed');
    expect(out.aiRun.errorCode).toBe('AI_TIMEOUT');
  });
});

describe('AI gateway: disabled paths', () => {
  it('does not call the provider when the school turned AI off', async () => {
    let called = false;
    const school = await createSchool({ settings: { aiEnabled: false } });
    const out = await run(() => {
      called = true;
      return { model: 'm', rawText: JSON.stringify(valid) };
    }, school);
    expect(called).toBe(false);
    expect(out).toMatchObject({ status: 'disabled', output: null });
    expect(out.aiRun.errorCode).toBe('AI_DISABLED_FOR_SCHOOL');
  });

  it('does not call the provider when none is configured', async () => {
    restore = withEnv({ AI_PROVIDER: 'none' });
    let called = false;
    const out = await run(() => {
      called = true;
      return { model: 'm', rawText: '{}' };
    });
    expect(called).toBe(false);
    expect(out.aiRun.errorCode).toBe('AI_NOT_CONFIGURED');
  });
});

describe('AI gateway: rate limits', () => {
  it('skips the provider over the per-person limit, so the manual path is used', async () => {
    restore = withEnv({ AI_RATE_LIMIT_USER_PER_MIN: '2' });
    let calls = 0;
    setMockResponder(() => {
      calls += 1;
      return { model: 'm', rawText: JSON.stringify(valid) };
    });
    const s = await createSchool();
    const actorId = s._id;
    const once = () => runAi({ prompt: extraction, school: s, actorId, ctx, meta: ctx });
    expect((await once()).status).toBe('succeeded');
    expect((await once()).status).toBe('succeeded');
    const third = await once();
    expect(third).toMatchObject({ status: 'rate_limited', output: null });
    expect(third.aiRun.errorCode).toBe('AI_RATE_LIMITED');
    expect(calls).toBe(2);
    expect(await AiRequest.countDocuments({ schoolId: s._id, status: 'rate_limited' })).toBe(1);
  });

  it('limits each school as a whole', async () => {
    restore = withEnv({ AI_RATE_LIMIT_SCHOOL_PER_MIN: '1' });
    setMockResponder(() => ({ model: 'm', rawText: JSON.stringify(valid) }));
    const s = await createSchool();
    expect((await run(null, s)).status).toBe('succeeded');
    expect((await run(null, s)).status).toBe('rate_limited');
    expect((await run(null, await createSchool())).status).toBe('succeeded');
  });
});

describe('redaction', () => {
  it('removes names, student numbers, emails and phone numbers but keeps ingredient words', () => {
    const { text, redactions } = redactIdentifiers(
      'For Ada Lovelace (DEMO-0001), call 555-123-4567 or ada@example.test. Ingredients: wheat flour, peanuts, Al dente pasta.',
      ['Ada', 'Lovelace', 'DEMO-0001', 'Al'],
    );
    expect(text).not.toMatch(/Ada|Lovelace|DEMO-0001|555|example\.test/);
    expect(text).toMatch(/wheat flour, peanuts, Al dente/);
    expect(redactions).toBeGreaterThanOrEqual(5);
  });
});

describe('OpenAI-compatible adapter', () => {
  it('sends a strict JSON-schema request with the key only in the header, and parses output', async () => {
    restore = withEnv({ AI_OPENAI_API_KEY: 'test-key-not-real', AI_OPENAI_MODEL: 'test-model' });
    let seen;
    const fetchImpl = async (url, init) => {
      seen = { url, init, body: JSON.parse(init.body) };
      return {
        ok: true,
        status: 200,
        json: async () => ({
          model: 'test-model',
          status: 'completed',
          output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(valid) }] }],
          usage: { input_tokens: 10, output_tokens: 20 },
        }),
      };
    };
    const res = await openaiGenerate(
      {
        system: extraction.system,
        input: { text: 'hello', image: { mimeType: 'image/png', base64: 'AAAA' } },
        jsonSchema: extraction.jsonSchema,
        timeoutMs: 1000,
        signal: new AbortController().signal,
        meta: {},
      },
      { fetchImpl },
    );
    expect(seen.url).toMatch(/\/responses$/);
    expect(seen.init.headers.Authorization).toBe('Bearer test-key-not-real');
    expect(seen.init.body).not.toContain('test-key-not-real');
    expect(seen.body).toMatchObject({ model: 'test-model', store: false });
    expect(seen.body.text.format).toMatchObject({ type: 'json_schema', strict: true });
    expect(seen.body.input[0].content[1].image_url).toBe('data:image/png;base64,AAAA');
    expect(JSON.parse(res.rawText)).toEqual(valid);
    expect(res.tokenUsage).toEqual({ in: 10, out: 20 });
    expect(res.refused).toBe(false);
  });

  it('maps HTTP errors to codes and marks retryable ones', async () => {
    restore = withEnv({ AI_OPENAI_API_KEY: 'test-key-not-real', AI_OPENAI_MODEL: 'test-model' });
    const req = {
      system: '',
      input: { text: '', image: null },
      jsonSchema: {},
      timeoutMs: 1,
      signal: undefined,
      meta: {},
    };
    for (const [status, code, transient] of [
      [429, 'AI_RATE_LIMITED', true],
      [503, 'AI_PROVIDER_ERROR', true],
      [400, 'AI_PROVIDER_REJECTED', false],
    ]) {
      const err = await openaiGenerate(req, { fetchImpl: async () => ({ ok: false, status }) }).catch(
        (e) => e,
      );
      expect(err).toMatchObject({ code, transient });
      expect(String(err.message)).not.toContain('test-key-not-real');
    }
  });

  it('detects refusals', async () => {
    restore = withEnv({ AI_OPENAI_API_KEY: 'k', AI_OPENAI_MODEL: 'm' });
    const res = await openaiGenerate(
      {
        system: '',
        input: { text: '', image: null },
        jsonSchema: {},
        timeoutMs: 1,
        signal: undefined,
        meta: {},
      },
      {
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          json: async () => ({
            output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'no' }] }],
          }),
        }),
      },
    );
    expect(res.refused).toBe(true);
  });
});

describe('AI module boundary', () => {
  it('no file in the AI module can write a record: it imports no model but its own log, and no service', () => {
    const root = new URL('../src/modules/ai/', import.meta.url);
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- paths inside this repository or the local pub cache
    const files = readdirSync(root, { recursive: true }).filter((f) => String(f).endsWith('.js'));
    expect(files.length).toBeGreaterThan(12);
    for (const f of files) {
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- files under the repo's AI module
      const src = readFileSync(new URL(String(f), root), 'utf8');
      const imports = [...src.matchAll(/from\s+'([^']+)'/g)]
        .map((m) => m[1])
        .filter((x) => x.startsWith('.'));
      for (const i of imports) {
        // Pure domain validators (no database access) are allowed; models and services are not.
        expect(i, `${f} imports ${i}`).not.toMatch(/\.service\.js$|\.routes\.js$/);
        if (i.endsWith('.model.js')) expect(i, `${f} imports ${i}`).toBe('./ai-request.model.js');
        if (i.includes('/domain/')) {
          // eslint-disable-next-line security/detect-non-literal-fs-filename -- resolved repo file
          const dep = readFileSync(new URL(i, new URL(String(f), root)), 'utf8');
          expect(dep, `${i} must stay free of database access`).not.toMatch(
            /from\s+'[^']*(model|mongoose|service)/,
          );
        }
      }
    }
    // The gateway itself writes exactly one thing: its metadata log entry.
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- paths inside this repository or the local pub cache
    const gateway = readFileSync(new URL('ai.service.js', root), 'utf8');
    expect([...gateway.matchAll(/(\w+)\.create\(/g)].map((m) => m[1])).toEqual(['AiRequest']);
  });
});
