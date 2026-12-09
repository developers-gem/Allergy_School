import { diffCounts, diffPlanContent } from '../../lib/plan-diff.js';
import { cx } from '../../components/ui/index.js';

const STYLE = {
  added: { label: 'Added', cls: 'border-teal-700 bg-teal-50' },
  removed: { label: 'Removed', cls: 'border-red-700 bg-red-50 line-through decoration-red-700/60' },
  changed: { label: 'Changed', cls: 'border-amber-700 bg-amber-50' },
  same: { label: 'Unchanged', cls: 'border-transparent' },
};

/**
 * Side-by-side reading of what changed between two plan versions, matched by paragraph id.
 * Each change is labelled in text (not colour alone).
 * @param {{ before: any, after: any, beforeLabel?: string, afterLabel?: string, showUnchanged?: boolean }} props
 */
export function VersionDiff({
  before,
  after,
  beforeLabel = 'Previous',
  afterLabel = 'This version',
  showUnchanged = false,
}) {
  const diff = diffPlanContent(before?.content, after?.content);
  const counts = diffCounts(diff);
  const changes = (counts.added ?? 0) + (counts.removed ?? 0) + (counts.changed ?? 0);
  return (
    <div
      className="flex flex-col gap-4"
      aria-label={`Changes from ${beforeLabel} to ${afterLabel}`}
      role="region"
    >
      <p className="text-body-sm text-text-muted" aria-live="polite">
        {changes === 0
          ? 'No paragraph changes.'
          : `${counts.added ?? 0} added, ${counts.changed ?? 0} changed, ${counts.removed ?? 0} removed.`}
      </p>
      {diff.map((section) => {
        const rows = showUnchanged ? section.rows : section.rows.filter((r) => r.kind !== 'same');
        if (!rows.length && !section.titleChanged) return null;
        return (
          <section key={section.key} className="flex flex-col gap-2">
            <h4 className="text-label font-semibold">
              {section.title}
              {section.titleChanged ? (
                <span className="ml-2 font-normal text-text-muted">(title changed)</span>
              ) : null}
            </h4>
            <ul className="flex flex-col gap-2">
              {rows.map((r) => (
                <li
                  key={`${r.kind}-${r.pid}`}
                  className={cx('rounded-md border-l-4 px-3 py-2', STYLE[r.kind].cls)}
                >
                  <span className="block text-overline font-semibold tracking-[0.06em] uppercase">
                    {STYLE[r.kind].label}
                  </span>
                  {r.kind === 'changed' ? (
                    <>
                      <span className="block text-body-sm text-text-muted">
                        <span className="sr-only">{beforeLabel}: </span>
                        <del>{r.before}</del>
                      </span>
                      <span className="block">
                        <span className="sr-only">{afterLabel}: </span>
                        <ins className="no-underline">{r.after}</ins>
                      </span>
                    </>
                  ) : (
                    <span className="block">{r.after ?? r.before}</span>
                  )}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
