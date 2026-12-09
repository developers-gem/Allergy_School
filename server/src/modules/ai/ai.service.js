// @ts-check
import { createHash } from 'node:crypto';
import { env } from '../../config/env.js';
import { logger } from '../../utils/logger.js';
import { AiRequest } from './ai-request.model.js';
import { getProvider } from './providers/index.js';

/**
 * The only way the platform calls an AI model. It returns a validated DRAFT (or nothing) plus an
 * `aiRun` provenance record. It never writes clinical or decision records: callers store the
 * output as a draft that a person must review. (A test checks this module's imports.)
 *
 * @typedef {{ task: string, version: string, system: string, jsonSchema: any, outputSchema: import('zod').ZodTypeAny,
 *   buildInput: (ctx: any) => { text: string, image: any }, postValidate?: (out: any, ctx: any) => any }} PromptModule
 * @typedef {{ task: string, provider: string, model: string, promptVersion: string, inputHash: string, status: string,
 *   errorCode: string|null, startedAt: Date, completedAt: Date, latencyMs: number, tokenUsage: { in: number, out: number } }} AiRun
 */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Sliding one-minute windows of AI call times, per person and per school (this API instance only). */
const windows = new Map();
function overLimit(key, limit, now) {
  const recent = (windows.get(key) ?? []).filter((t) => now - t < 60_000);
  const over = recent.length >= limit;
  if (!over) recent.push(now);
  windows.set(key, recent);
  if (windows.size > 10_000) windows.clear();
  return over;
}
/** Test helper. */
export function resetAiRateLimits() {
  windows.clear();
}

/**
 * @param {{ prompt: PromptModule, school: any, actorId?: any, ctx: any, meta?: any, subject?: { type: string, id: any } }} p
 * @returns {Promise<{ status: string, output: any, aiRun: AiRun }>}
 */
export async function runAi({ prompt, school, actorId = null, ctx, meta = {}, subject }) {
  const e = env();
  const startedAt = new Date();
  const providerName = e.aiProvider;
  const input = prompt.buildInput(ctx);
  const inputHash = createHash('sha256')
    .update(input.text)
    .update(input.image ? createHash('sha256').update(input.image.base64).digest('hex') : '')
    .digest('hex');
  /** @type {AiRun} */
  const aiRun = {
    task: prompt.task,
    provider: providerName,
    model: '',
    promptVersion: prompt.version,
    inputHash,
    status: 'failed',
    errorCode: null,
    startedAt,
    completedAt: startedAt,
    latencyMs: 0,
    tokenUsage: { in: 0, out: 0 },
  };
  let output = null;
  let attempts = 0;

  const finish = async () => {
    aiRun.completedAt = new Date();
    aiRun.latencyMs = aiRun.completedAt.getTime() - startedAt.getTime();
    await AiRequest.create({
      schoolId: school._id,
      task: aiRun.task,
      provider: aiRun.provider,
      model: aiRun.model,
      promptVersion: aiRun.promptVersion,
      inputHash,
      status: aiRun.status,
      errorCode: aiRun.errorCode,
      latencyMs: aiRun.latencyMs,
      attempts,
      tokenUsage: aiRun.tokenUsage,
      actorId,
      subject: subject ?? { type: null, id: null },
    });
    return { status: aiRun.status, output, aiRun };
  };

  if (providerName === 'none' || school.settings?.aiEnabled === false) {
    aiRun.status = 'disabled';
    aiRun.errorCode = providerName === 'none' ? 'AI_NOT_CONFIGURED' : 'AI_DISABLED_FOR_SCHOOL';
    return finish();
  }

  // Over the limit, the call is skipped and the caller's manual path is used (as when AI is off).
  const now = Date.now();
  if (
    (actorId && overLimit(`user:${actorId}`, e.AI_RATE_LIMIT_USER_PER_MIN, now)) ||
    overLimit(`school:${school._id}`, e.AI_RATE_LIMIT_SCHOOL_PER_MIN, now)
  ) {
    aiRun.status = 'rate_limited';
    aiRun.errorCode = 'AI_RATE_LIMITED';
    logger.warn({ task: prompt.task }, 'AI call skipped: rate limit');
    return finish();
  }

  const provider = getProvider(providerName);
  /** @type {import('./providers/mock.js').ProviderResponse | null} */
  let response = null;
  while (attempts < 2 && !response) {
    attempts += 1;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), e.AI_TIMEOUT_MS);
    try {
      response = await Promise.race([
        provider.generateStructured({
          task: prompt.task,
          system: prompt.system,
          input,
          jsonSchema: prompt.jsonSchema,
          timeoutMs: e.AI_TIMEOUT_MS,
          signal: controller.signal,
          meta,
        }),
        new Promise((_, reject) =>
          controller.signal.addEventListener('abort', () =>
            reject(Object.assign(new Error('AI request timed out'), { code: 'AI_TIMEOUT' })),
          ),
        ),
      ]);
    } catch (err) {
      const code = /** @type {any} */ (err)?.code ?? 'AI_PROVIDER_ERROR';
      aiRun.errorCode = code;
      // Codes and status only: never the request, response or label text.
      logger.warn(
        { task: prompt.task, provider: providerName, code, attempt: attempts },
        'AI provider call failed',
      );
      if (!(/** @type {any} */ (err)?.transient) || attempts >= 2) return finish();
      await sleep(250);
    } finally {
      clearTimeout(timer);
    }
  }
  if (!response) return finish();
  aiRun.model = response.model ?? '';
  aiRun.tokenUsage = response.tokenUsage ?? aiRun.tokenUsage;
  aiRun.errorCode = null;

  if (response.refused) {
    aiRun.status = 'refused';
    aiRun.errorCode = 'AI_REFUSED';
    return finish();
  }
  const raw = String(response.rawText ?? '');
  const reject = (code) => {
    aiRun.status = 'rejected_validation';
    aiRun.errorCode = code;
    return finish();
  };
  if (Buffer.byteLength(raw, 'utf8') > e.AI_MAX_OUTPUT_BYTES) return reject('AI_OUTPUT_TOO_LARGE');
  let json;
  try {
    json = JSON.parse(raw);
  } catch {
    return reject('AI_OUTPUT_MALFORMED');
  }
  const parsed = prompt.outputSchema.safeParse(json);
  if (!parsed.success) return reject('AI_OUTPUT_INVALID');
  // A prompt's domain check returns null when the output cannot be trusted (for example an answer
  // that cites paragraphs the plan does not have); nothing from it is kept.
  const checked = prompt.postValidate ? prompt.postValidate(parsed.data, ctx) : parsed.data;
  if (checked === null || checked === undefined) return reject('AI_OUTPUT_UNGROUNDED');
  output = checked;
  aiRun.status = 'succeeded';
  return finish();
}
