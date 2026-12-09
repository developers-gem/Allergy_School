import { describe, expect, it } from 'vitest';
import { validateGuideByPid } from '../../emergency-plans/domain/emergency-guide.js';
import { validateRoleBriefingByPid } from '../../emergency-plans/domain/role-briefing.js';
import * as guidePrompt from '../../ai/prompts/emergency-guide.js';
import * as briefingPrompt from '../../ai/prompts/role-briefing.js';
import * as staffPrompt from '../../ai/prompts/staff-plan-answer.js';

const plan = [
  { id: 'p_a', text: 'Hives, coughing or trouble breathing.' },
  { id: 'p_b', text: 'Give the epinephrine auto-injector 0.15 mg, then call 911.' },
  { id: 'p_c', text: 'The auto-injector is kept in the office cabinet.' },
];
const ctx = { paragraphs: plan.map((p) => ({ pid: p.id, text: p.text })) };

describe('emergency guide grounding (stored plans, by pid)', () => {
  it('keeps the plan’s exact words in plan order, whatever order the model used', () => {
    const groups = validateGuideByPid(plan, {
      sections: [
        { title: 'Medication location', paragraphIds: ['p_c'] },
        { title: 'Warning signs', paragraphIds: ['p_a'] },
        { title: 'Medication instructions', paragraphIds: ['p_b'] },
      ],
    });
    expect(groups.map((g) => [g.title, g.quotes])).toEqual([
      ['Warning signs', [plan[0].text]],
      ['Medication instructions', [plan[1].text]],
      ['Medication location', [plan[2].text]],
    ]);
  });
  it('rejects omitted, repeated and invented paragraphs', () => {
    for (const ids of [
      ['p_a', 'p_b'],
      ['p_a', 'p_b', 'p_c', 'p_a'],
      ['p_a', 'p_b', 'p_x'],
    ]) {
      expect(() =>
        validateGuideByPid(plan, { sections: [{ title: 'Other plan details', paragraphIds: ids }] }),
      ).toThrow();
    }
  });
  it('rejects a repeated section and unknown section titles', () => {
    expect(() =>
      validateGuideByPid(plan, {
        sections: [
          { title: 'Warning signs', paragraphIds: ['p_a'] },
          { title: 'Warning signs', paragraphIds: ['p_b', 'p_c'] },
        ],
      }),
    ).toThrow();
    expect(() =>
      validateGuideByPid(plan, {
        sections: [{ title: 'Treatment advice', paragraphIds: ['p_a', 'p_b', 'p_c'] }],
      }),
    ).toThrow();
  });
  it('rejects written text: the output may only hold ids', () => {
    expect(() =>
      validateGuideByPid(plan, {
        sections: [
          { title: 'Other plan details', paragraphIds: ['p_a', 'p_b', 'p_c'], text: 'Give two doses.' },
        ],
      }),
    ).toThrow();
  });
  it('the prompt check returns null instead of throwing', () => {
    expect(
      guidePrompt.postValidate({ sections: [{ title: 'Warning signs', paragraphIds: ['p_a'] }] }, ctx),
    ).toBeNull();
    const ok = { sections: [{ title: 'Other plan details', paragraphIds: ['p_a', 'p_b', 'p_c'] }] };
    expect(guidePrompt.postValidate(ok, ctx)).toEqual(ok);
  });
});

describe('role briefing grounding (stored plans, by pid)', () => {
  it('labels every paragraph once, keeping the exact text and order', () => {
    const out = validateRoleBriefingByPid(plan, {
      paragraphs: [
        { id: 'p_c', focus: 'Supporting plan context' },
        { id: 'p_a', focus: 'Shared response awareness' },
        { id: 'p_b', focus: 'Role assignment unclear' },
      ],
    });
    expect(out.map((p) => [p.id, p.text, p.focus])).toEqual([
      ['p_a', plan[0].text, 'Shared response awareness'],
      ['p_b', plan[1].text, 'Role assignment unclear'],
      ['p_c', plan[2].text, 'Supporting plan context'],
    ]);
  });
  it('rejects omitted, repeated and invented paragraphs and unknown labels', () => {
    const ctxFocus = (focus) => ({ id: 'p_b', focus });
    const bad = [
      [{ id: 'p_a', focus: 'Supporting plan context' }],
      [
        { id: 'p_a', focus: 'Supporting plan context' },
        { id: 'p_a', focus: 'Supporting plan context' },
        ctxFocus('Supporting plan context'),
      ],
      [
        { id: 'p_a', focus: 'Supporting plan context' },
        ctxFocus('Supporting plan context'),
        { id: 'p_z', focus: 'Supporting plan context' },
      ],
      [
        { id: 'p_a', focus: 'Administer medication' },
        ctxFocus('Supporting plan context'),
        { id: 'p_c', focus: 'Supporting plan context' },
      ],
    ];
    for (const paragraphs of bad) expect(briefingPrompt.postValidate({ paragraphs }, ctx)).toBeNull();
  });
  it('rejects rewritten treatment text in the output', () => {
    expect(() =>
      validateRoleBriefingByPid(plan, {
        paragraphs: plan.map((p) => ({
          id: p.id,
          focus: 'Direct role responsibility',
          text: 'Give 2 doses.',
        })),
      }),
    ).toThrow();
  });
});

describe('staff plan answer grounding', () => {
  const answer = (o) => ({
    answer: 'The plan says to give the auto-injector.',
    citations: ['p_b'],
    notInPlan: false,
    reviewNotes: [],
    ...o,
  });
  it('accepts a cited answer and an explicit not-in-plan answer', () => {
    expect(staffPrompt.postValidate(answer({}), ctx)).toBeTruthy();
    expect(
      staffPrompt.postValidate(
        answer({ answer: 'The plan does not cover this. Ask the nurse.', citations: [], notInPlan: true }),
        ctx,
      ),
    ).toBeTruthy();
  });
  it('rejects uncited, invented, duplicate and contradictory citations', () => {
    expect(staffPrompt.postValidate(answer({ citations: [] }), ctx)).toBeNull();
    expect(staffPrompt.postValidate(answer({ citations: ['p_q'] }), ctx)).toBeNull();
    expect(staffPrompt.postValidate(answer({ citations: ['p_b', 'p_b'] }), ctx)).toBeNull();
    expect(staffPrompt.postValidate(answer({ notInPlan: true }), ctx)).toBeNull();
  });
  it('rejects advice that is not quoted from a cited paragraph', () => {
    expect(staffPrompt.postValidate(answer({ answer: 'You should give a second dose.' }), ctx)).toBeNull();
    expect(staffPrompt.postValidate(answer({ answer: 'This looks like a mild reaction.' }), ctx)).toBeNull();
    // Advice-like wording that the cited plan paragraph itself contains is allowed.
    const ctx2 = {
      paragraphs: [{ pid: 'p_x', text: 'If symptoms return, staff should give the second auto-injector.' }],
    };
    expect(
      staffPrompt.postValidate(
        answer({ answer: 'The plan says: staff should give the second auto-injector.', citations: ['p_x'] }),
        ctx2,
      ),
    ).toBeTruthy();
  });
});
