import { AlertTriangle, CircleHelp, Search, ShieldAlert, Stethoscope } from 'lucide-react';
import { CAFETERIA_DECISION_LABELS } from '@allergy-school/shared';
import { Tag } from '../../components/ui/index.js';
import { humanize } from '../../lib/format.js';

/** Icon plus text for each outcome. Wording comes from the shared labels and never says "safe". */
const DECISIONS = {
  no_allergen_identified: { tone: 'teal', Icon: Search, short: 'No listed allergen found' },
  potential_allergen: { tone: 'red', Icon: ShieldAlert, short: 'Potential allergen' },
  further_verification: { tone: 'amber', Icon: AlertTriangle, short: 'Needs verification' },
  unable_to_determine: { tone: 'amber', Icon: CircleHelp, short: 'Unable to determine' },
  escalated_to_nurse: { tone: 'navy', Icon: Stethoscope, short: 'Escalated to nurse' },
};

/** @param {{ decision: string, long?: boolean }} p */
export function DecisionChip({ decision, long = false }) {
  const d = DECISIONS[decision] ?? { tone: 'neutral', Icon: CircleHelp, short: humanize(decision) };
  return (
    <Tag tone={/** @type {any} */ (d.tone)}>
      <d.Icon aria-hidden="true" className="size-3.5" />
      {long ? (CAFETERIA_DECISION_LABELS[decision] ?? d.short) : d.short}
    </Tag>
  );
}

export const MATCH_KIND_LABEL = {
  ingredient: 'Listed ingredient',
  synonym: 'Another name for the allergen',
  contains: '"Contains" statement',
  cross_contact: 'May contain / shared equipment',
  uncertain: 'Possible — check the label',
};

export const MATCH_SOURCE_LABEL = {
  deterministic: 'Allergen dictionary',
  both: 'Allergen dictionary (AI draft agreed)',
  ai: 'AI draft only — not confirmed by the dictionary',
};
