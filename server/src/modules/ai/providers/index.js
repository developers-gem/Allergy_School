// @ts-check
import * as mock from './mock.js';
import * as openai from './openai.js';

/** @type {Record<string, { generateStructured: (req: import('./mock.js').ProviderRequest) => Promise<import('./mock.js').ProviderResponse> }>} */
const providers = { mock, openai };

/** @param {string} name */
export function getProvider(name) {
  const p = providers[name];
  if (!p) throw new Error(`Unknown AI provider: ${name}`);
  return p;
}
