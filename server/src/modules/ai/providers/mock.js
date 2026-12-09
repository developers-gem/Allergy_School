// @ts-check
/**
 * Deterministic provider for development, tests and CI. It does not "understand" anything: for
 * pasted text it splits out allergen statements and reports supplied terms that literally appear;
 * for images it reports that it cannot read them. Tests can replace the responder to simulate
 * malformed, oversized, off-schema, refused or slow output.
 */

/** @typedef {{ task?: string, system: string, input: { text: string, image: any }, jsonSchema: any, timeoutMs: number, signal: AbortSignal, meta: any }} ProviderRequest */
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
  if (req.task === 'plan_answer') return planAnswer(req.meta ?? {});
  if (req.task === 'plan_translation') return planTranslation(req.meta ?? {});
  if (req.task === 'incident_report') return incidentReport(req.meta ?? {});
  if (req.task === 'staff_plan_answer') return planAnswer(req.meta ?? {});
  if (req.task === 'emergency_guide') return emergencyGuide(req.meta ?? {});
  if (req.task === 'role_briefing') return roleBriefing(req.meta ?? {});
  if (req.task === 'activity_insight') return activityInsight(req.meta ?? {});
  if (req.task === 'task_blockers') return taskBlockers(req.meta ?? {});
  if (req.task === 'task_priorities') return taskPriorities(req.meta ?? {});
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

const words = (t) =>
  new Set(
    String(t)
      .toLowerCase()
      .match(/\p{L}{4,}/gu) ?? [],
  );

/** Cites the plan paragraphs that share the most words with the question, or reports "not in plan". */
function planAnswer({ paragraphs = [], question = '' }) {
  const q = words(question);
  const scored = paragraphs
    .map((p) => ({ p, score: [...words(p.text)].filter((w) => q.has(w)).length }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 2)
    .map((x) => x.p);
  const answer = scored.length
    ? `The approved plan says: ${scored.map((p) => p.text).join(' ')}`
    : 'The approved plan does not cover this question. The school nurse will follow up with you.';
  return {
    model: 'mock-1',
    rawText: JSON.stringify({
      answer,
      citations: scored.map((p) => p.pid),
      notInPlan: scored.length === 0,
      reviewNotes: ['Development provider: answer assembled from plan text by word overlap.'],
    }),
  };
}

/** A visibly marked pseudo-translation that keeps every number, name and placeholder unchanged. */
function planTranslation({ paragraphs = [], language = 'xx' }) {
  return {
    model: 'mock-1',
    rawText: JSON.stringify({
      paragraphs: paragraphs.map((p) => ({ id: p.pid, text: `[${language}] ${p.text}` })),
      reviewNotes: ['Development provider: this is not a real translation.'],
    }),
  };
}

const PHRASE = {
  started: 'emergency mode was started',
  epinephrine_given: 'staff recorded that epinephrine was given',
  emergency_services_called: 'staff recorded that emergency services were called',
  family_contacted: 'staff recorded that the family was contacted',
  nurse_arrived: 'staff recorded that the nurse arrived',
  handover: 'staff recorded a handover',
  note: 'a note was recorded',
  correction: 'a correction was recorded',
  ended: 'emergency mode was ended',
};
const SECTION_OF = {
  started: 'timeline',
  note: 'overview',
  correction: 'timeline',
  ended: 'outcome',
};

/**
 * One cited sentence per timeline entry, grouped into sections, plus missing-information prompts
 * for steps that were not recorded. Purely mechanical: it restates entries, it judges nothing.
 */
function incidentReport({ events = [] }) {
  const sections = new Map();
  for (const e of events) {
    const key = SECTION_OF[e.type] ?? 'actions_taken';
    const details = [
      e.device ? `device: ${e.device}` : '',
      e.to ? `to: ${e.to}` : '',
      e.text ? `"${e.text}"` : '',
    ]
      .filter(Boolean)
      .join('; ');
    const text = `At ${e.time}, ${PHRASE[e.type] ?? 'an entry was recorded'}${details ? ` (${details})` : ''}.`;
    if (!sections.has(key)) sections.set(key, []);
    sections.get(key).push({ text, eventIds: [e.id] });
  }
  const has = (t) => events.some((e) => e.type === t);
  const missingInformation = [
    has('family_contacted') ? '' : 'Whether and when the family was contacted is not recorded.',
    has('nurse_arrived') ? '' : 'Whether the nurse attended is not recorded.',
    'What the child ate or touched before the incident is not recorded.',
  ].filter(Boolean);
  return {
    model: 'mock-1',
    rawText: JSON.stringify({
      sections: [...sections].map(([key, sentences]) => ({ key, sentences })),
      followUps: events.length
        ? [
            {
              category: 'review_documentation',
              text: 'Check the recorded times against the accounts of the staff involved.',
              eventIds: [events[0].id],
            },
          ]
        : [],
      missingInformation,
      reviewNotes: ['Development provider: sentences restate the timeline entries mechanically.'],
    }),
  };
}

const json = (value) => ({ model: 'mock-1', rawText: JSON.stringify(value) });

/** Development guide: sort paragraphs by keywords. Every paragraph lands in exactly one section. */
function emergencyGuide({ paragraphs = [] }) {
  const sectionOf = (text) => {
    const t = text.toLowerCase();
    if (/\b(kept|stored|located|bag|cabinet|office|carries)\b/.test(t)) return 'Medication location';
    if (/\b(epinephrine|auto-injector|inject|dose|mg|antihistamine|medication)\b/.test(t))
      return 'Medication instructions';
    if (/\b(sign|symptom|hives|swelling|wheez|itch|cough|vomit)/.test(t)) return 'Warning signs';
    if (/\b(call|911|stay|notify|lay|position|contact)\b/.test(t)) return 'Response actions';
    return 'Other plan details';
  };
  const sections = new Map();
  for (const p of paragraphs) {
    const title = sectionOf(p.text);
    sections.set(title, [...(sections.get(title) ?? []), p.pid]);
  }
  return json({ sections: [...sections].map(([title, paragraphIds]) => ({ title, paragraphIds })) });
}

/** Development briefing: label each paragraph by simple role keywords. */
function roleBriefing({ paragraphs = [], role = '' }) {
  const roleWords = {
    'Cafeteria staff': /\b(food|lunch|cafeteria|meal|snack|label)/,
    'Classroom teacher': /\b(class|classroom|teacher|snack|party)/,
    'Transport staff': /\b(bus|transport|trip)/,
    'Coach / activity staff': /\b(sport|activity|trip|field)/,
    'Office staff': /\b(office|call|contact|parent|guardian)/,
  };
  const own = roleWords[role];
  return json({
    paragraphs: paragraphs.map((p) => {
      const t = p.text.toLowerCase();
      let focus = 'Supporting plan context';
      if (own?.test(t) || role === 'School nurse') focus = 'Direct role responsibility';
      else if (/\b(epinephrine|auto-injector|call|911|stay)\b/.test(t)) focus = 'Shared response awareness';
      return { id: p.pid, focus };
    }),
  });
}

/** Development insight: restate the evidence it was given, using only its own numbers. */
function activityInsight({ evidence = [], days = 0 }) {
  const shown = evidence.filter((e) => !e.suppressed && e.total > 0);
  return json({
    trends: shown.slice(0, 3).map((e) => ({
      category: e.category,
      observation:
        e.comparisonDays > 0
          ? `${e.label}: ${e.total} in ${days} days (${e.firstBlock} in the first ${e.comparisonDays} days, ${e.lastBlock} in the last ${e.comparisonDays}).`
          : `${e.label}: ${e.total} in ${days} days.`,
    })),
    improvements: shown.slice(0, 1).map((e) => ({
      category: e.category,
      suggestion: `Review how ${e.label.toLowerCase()} are handled with the staff involved.`,
      rationale: `It is the busiest category in this range, with ${e.total} recorded.`,
    })),
    limitations: [
      'Counts show how often something was recorded, not why or how well.',
      'Categories with very small counts are hidden to protect privacy.',
      'Development provider: text assembled from the counts, not a real analysis.',
    ],
  });
}

/** Development blocker review: blocked tasks form one recurring blocker when there are two or more. */
function taskBlockers({ tasks = [] }) {
  const blocked = tasks.filter((t) => t.status === 'blocked').map((t) => t.taskNumber);
  const late = tasks.filter((t) => t.overdue).map((t) => t.taskNumber);
  return json({
    blockers:
      blocked.length >= 2
        ? [
            {
              title: 'Several tasks are blocked',
              observation: 'These tasks are marked blocked; their reasons may share a cause.',
              taskNumbers: blocked,
            },
          ]
        : [],
    nextSteps: [...new Set([...blocked, ...late])].slice(0, 8).map((n) => ({
      suggestion: `Agree a next step for task ${n} with its owner.`,
      rationale: 'It is blocked or past its due date.',
      taskNumbers: [n],
    })),
    limitations: [
      'Only the selected tasks and their written notes were considered.',
      'Development provider: grouping by status, not a real analysis.',
    ],
  });
}

/** Development priority review: overdue or blocked → at risk; due within 3 days → watch. */
function taskPriorities({ evidence = [] }) {
  return json({
    priorities: evidence
      .filter((t) => t.status !== 'completed')
      .map((t) => {
        const risk =
          t.overdue || t.status === 'blocked' ? 'at_risk' : t.daysUntilDue <= 3 ? 'watch' : 'no_signal';
        return {
          taskNumber: t.taskNumber,
          risk,
          rationale:
            risk === 'at_risk'
              ? 'It is overdue or blocked.'
              : risk === 'watch'
                ? 'It is due soon.'
                : 'Nothing in the evidence suggests a risk.',
          nextStep: risk === 'no_signal' ? 'Keep to the current plan.' : 'Check in with the owner this week.',
        };
      }),
    limitations: ['Based only on status and due dates of the selected tasks.', 'Development provider.'],
  });
}
