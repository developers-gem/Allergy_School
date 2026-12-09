// @ts-check
import { env } from '../../../config/env.js';

/**
 * OpenAI-compatible Responses API adapter (structured JSON output). Configured only through
 * environment variables; the key is sent in the Authorization header and never logged.
 * @param {import('./mock.js').ProviderRequest} req
 * @param {{ fetchImpl?: typeof fetch }} [deps]
 * @returns {Promise<import('./mock.js').ProviderResponse>}
 */
export async function generateStructured(req, deps = {}) {
  const e = env();
  const doFetch = deps.fetchImpl ?? fetch;
  /** @type {any[]} */
  const content = [{ type: 'input_text', text: req.input.text }];
  if (req.input.image)
    content.push({
      type: 'input_image',
      image_url: `data:${req.input.image.mimeType};base64,${req.input.image.base64}`,
      detail: 'high',
    });
  const res = await doFetch(`${e.AI_OPENAI_BASE_URL.replace(/\/$/, '')}/responses`, {
    method: 'POST',
    signal: req.signal,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${e.AI_OPENAI_API_KEY}` },
    body: JSON.stringify({
      model: e.AI_OPENAI_MODEL,
      instructions: req.system,
      input: [{ role: 'user', content }],
      text: {
        format: { type: 'json_schema', name: 'structured_output', strict: true, schema: req.jsonSchema },
      },
      store: false,
    }),
  });
  if (!res.ok) {
    const err = /** @type {any} */ (new Error(`Provider HTTP ${res.status}`));
    err.code =
      res.status === 429
        ? 'AI_RATE_LIMITED'
        : res.status >= 500
          ? 'AI_PROVIDER_ERROR'
          : 'AI_PROVIDER_REJECTED';
    err.transient = res.status === 429 || res.status >= 500;
    throw err;
  }
  const body = /** @type {any} */ (await res.json());
  const refused = (body.output ?? []).some((o) => (o.content ?? []).some((c) => c.type === 'refusal'));
  const rawText = (body.output ?? [])
    .flatMap((o) =>
      o.type === 'message'
        ? (o.content ?? []).filter((c) => c.type === 'output_text').map((c) => c.text)
        : [],
    )
    .join('');
  return {
    model: body.model ?? e.AI_OPENAI_MODEL,
    rawText,
    refused: refused || body.status === 'incomplete',
    tokenUsage: { in: body.usage?.input_tokens ?? 0, out: body.usage?.output_tokens ?? 0 },
  };
}
