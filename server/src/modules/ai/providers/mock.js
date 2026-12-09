// @ts-check
/**
 * Deterministic provider for development, tests and CI. It does not "understand" anything: for
 * pasted text it splits out allergen statements and reports supplied terms that literally appear;
 * for images it reports that it cannot read them. Tests can replace the responder to simulate
 * malformed, oversized, off-schema, refused or slow output.
 */

/** @typedef {{ system: string, input: { text: string, image: any }, jsonSchema: any, timeoutMs: number, signal: AbortSignal, meta: any }} ProviderRequest */
/** @typedef {{ rawText: string, model: string, tokenUsage?: { in: number, out: number }, refused?: boolean }} ProviderResponse */

/** @type {null | ((req: ProviderRequest) => Promise<ProviderResponse> | ProviderResponse)} */
let override = null;

/** Test-only hook. Ignored outside NODE_ENV=test. */
export function setMockResponder(fn) {
  if (process.env.NODE_ENV !== 'test') return;
  override = fn;
}

const STATEMENT =
  /^(contains|may contain|may also contain|produced|processed|made|manufactured|packed)\b[^.\n]*[.\n]?/gim;

/** @param {ProviderRequest} req @returns {Promise<ProviderResponse>} */
export async function generateStructured(req) {
  if (override) return override(req);
  const { allergenTerms = [], text = '', hasImage = false } = req.meta ?? {};
  if (hasImage && !text) {
    return {
      model: 'mock-1',
      rawText: JSON.stringify({
        productName: '',
        ingredients: '',
        allergenStatement: '',
        readable: false,
        warnings: ['The development AI provider cannot read photos. Type the label text from the photo.'],
        possibleAllergens: [],
      }),
    };
  }
  const statements = (text.match(STATEMENT) ?? []).map((s) => s.trim());
  const ingredients = text.replace(STATEMENT, '').replace(/\s+\n/g, '\n').trim();
  const lower = text.toLowerCase();
  const possibleAllergens = allergenTerms
    .filter((t) => t && lower.includes(String(t).toLowerCase().replace(/s$/, '')))
    .map((t) => {
      const inStatement = statements.find((s) =>
        s.toLowerCase().includes(String(t).toLowerCase().replace(/s$/, '')),
      );
      return {
        allergen: t,
        evidence: inStatement ?? `Ingredient text mentions ${t}.`,
        kind: inStatement
          ? /^may/i.test(inStatement) || /processed|facility|equipment/i.test(inStatement)
            ? 'cross_contact'
            : 'contains'
          : 'ingredient',
      };
    });
  return {
    model: 'mock-1',
    tokenUsage: { in: Math.ceil(text.length / 4), out: 0 },
    rawText: JSON.stringify({
      productName: '',
      ingredients,
      allergenStatement: statements.join(' '),
      readable: true,
      warnings: ['Check the full original label, including may-contain and shared-equipment statements.'],
      possibleAllergens,
    }),
  };
}
