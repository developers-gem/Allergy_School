import { formatDateTime, humanize } from '../../lib/format.js';

const LABELS = {
  'student.created': 'Student record created',
  'student.updated': 'Student details updated',
  'allergy.created': 'Allergy added',
  'allergy.updated': 'Allergy edited',
  'allergy.verified': 'Allergy verified',
  'allergy.rejected': 'Allergy marked as rejected',
  'allergy.removed': 'Allergy removed',
  'change_request.submitted': 'Family sent an update',
  'change_request.applied': 'Family update applied',
  'change_request.declined': 'Family update declined',
  'change_request.withdrawn': 'Family withdrew an update',
  'plan.version_created': 'Plan draft started',
  'plan.version_updated': 'Plan draft edited',
  'plan.version_submitted': 'Plan submitted for approval',
  'plan.version_approved': 'Plan approved',
  'plan.version_rejected': 'Plan draft rejected',
  'plan.version_superseded': 'Plan replaced by a newer version',
  'plan.version_expired': 'Plan passed its review date',
  'file.uploaded': 'Document uploaded',
  'file.download_issued': 'Document opened',
  'file.rejected': 'Document rejected',
};

/** "avoidanceInstructions" → "Avoidance instructions". */
export const fieldLabel = (f) => humanize(f.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase());

export const timelineLabel = (action) => LABELS[action] ?? humanize(action.replace(/\./g, ' '));

/**
 * Chronological list of audit events. Shows who did what and which fields changed, never the values.
 * @param {{ entries: any[], timeZone?: string }} props
 */
export function Timeline({ entries, timeZone }) {
  if (!entries.length) return <p className="text-body-sm text-text-muted">Nothing has been recorded yet.</p>;
  return (
    <ol className="relative flex flex-col gap-5 border-l border-border pl-5">
      {entries.map((e) => (
        <li key={e.id} className="relative">
          <span
            aria-hidden="true"
            className="absolute top-1.5 -left-[25px] size-2.5 rounded-full bg-navy-600"
          />
          <p className="font-medium">{timelineLabel(e.action)}</p>
          <p className="text-body-sm text-text-muted">
            <time dateTime={e.at}>{formatDateTime(e.at, timeZone)}</time>
            {' · '}
            {e.actorName ?? 'Unknown user'}
          </p>
          {e.changes?.length ? (
            <p className="text-body-sm text-text-muted">Fields: {e.changes.map(fieldLabel).join(', ')}</p>
          ) : null}
        </li>
      ))}
    </ol>
  );
}
