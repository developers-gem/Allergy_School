import { expect, it } from 'vitest';
import { assessmentLabel, assessmentOptions } from '../cafeteria-decisions.js';

it('labels known assessments and passes unknown values through', () => {
  expect(assessmentOptions.map((o) => o.value)).toEqual([
    'potential_allergen',
    'no_match_identified',
    'needs_further_review',
  ]);
  expect(assessmentLabel('no_match_identified')).toBe('No match identified after review');
  expect(assessmentLabel('other')).toBe('other');
});
