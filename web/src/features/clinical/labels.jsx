import { CheckCircle2, CircleDashed, Clock, FileClock, Hourglass, PauseCircle, XCircle } from 'lucide-react';
import { Tag } from '../../components/ui/index.js';
import { humanize } from '../../lib/format.js';

const CHIPS = {
  // Allergy verification
  verified: { tone: 'teal', Icon: CheckCircle2, label: 'Verified' },
  unverified: { tone: 'amber', Icon: CircleDashed, label: 'Not verified' },
  pending_review: { tone: 'amber', Icon: Clock, label: 'Needs review' },
  rejected: { tone: 'red', Icon: XCircle, label: 'Rejected' },
  // Change requests
  submitted: { tone: 'amber', Icon: Clock, label: 'Waiting for review' },
  applied: { tone: 'teal', Icon: CheckCircle2, label: 'Applied' },
  declined: { tone: 'neutral', Icon: XCircle, label: 'Declined' },
  withdrawn: { tone: 'neutral', Icon: PauseCircle, label: 'Withdrawn' },
  // Plan versions and plans
  draft: { tone: 'neutral', Icon: FileClock, label: 'Draft' },
  approved: { tone: 'teal', Icon: CheckCircle2, label: 'Approved' },
  superseded: { tone: 'neutral', Icon: PauseCircle, label: 'Superseded' },
  expired: { tone: 'red', Icon: Hourglass, label: 'Expired' },
  none: { tone: 'neutral', Icon: CircleDashed, label: 'No approved plan' },
};

/** Status chip for clinical states: always an icon plus text. @param {{ status: string, label?: string }} p */
export function ClinicalChip({ status, label }) {
  const c = CHIPS[status] ?? { tone: 'neutral', Icon: CircleDashed, label: humanize(status) };
  return (
    <Tag tone={/** @type {any} */ (c.tone)}>
      <c.Icon aria-hidden="true" className="size-3.5" />
      {label ?? c.label}
    </Tag>
  );
}

/**
 * Severity exactly as a person recorded it. Never computed or inferred.
 * @param {{ severity: { level: string, asRecorded?: string } }} p
 */
export function RecordedSeverity({ severity }) {
  const level = severity?.level ?? 'unspecified';
  return (
    <span className="flex flex-col">
      <span className="font-medium">
        {level === 'unspecified' ? 'Not stated on source' : `${humanize(level)} (as recorded)`}
      </span>
      {severity?.asRecorded ? (
        <span className="text-body-sm text-text-muted">“{severity.asRecorded}”</span>
      ) : null}
    </span>
  );
}

export const formatBytes = (n) =>
  n >= 1024 * 1024 ? `${(n / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
