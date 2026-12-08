import { CheckCircle2, CircleDashed, Clock, MailX, PauseCircle, XCircle } from 'lucide-react';
import { initials } from '../../lib/format.js';
import { cx } from './cx.js';

/** @param {{ tone?: 'neutral'|'navy'|'teal'|'amber'|'red', children: any, className?: string }} props */
export function Tag({ tone = 'neutral', children, className }) {
  const tones = {
    neutral: 'border-border-strong bg-canvas text-text-muted',
    navy: 'border-navy-600/30 bg-navy-100 text-navy-800',
    teal: 'border-teal-700/30 bg-teal-50 text-teal-700',
    amber: 'border-amber-700/30 bg-amber-50 text-amber-700',
    red: 'border-red-700/30 bg-red-50 text-red-700',
  };
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1 rounded-sm border px-1.5 py-0.5 text-label font-medium',
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

/** Status always pairs an icon with text (never colour alone). */
const STATUS = {
  active: { tone: 'teal', Icon: CheckCircle2, label: 'Active' },
  enrolled: { tone: 'teal', Icon: CheckCircle2, label: 'Enrolled' },
  accepted: { tone: 'teal', Icon: CheckCircle2, label: 'Accepted' },
  pending: { tone: 'amber', Icon: Clock, label: 'Pending' },
  invited: { tone: 'amber', Icon: Clock, label: 'Invited' },
  onboarding: { tone: 'amber', Icon: CircleDashed, label: 'Onboarding' },
  trialing: { tone: 'amber', Icon: CircleDashed, label: 'Trial' },
  expired: { tone: 'neutral', Icon: MailX, label: 'Expired' },
  revoked: { tone: 'neutral', Icon: XCircle, label: 'Revoked' },
  deactivated: { tone: 'neutral', Icon: PauseCircle, label: 'Deactivated' },
  withdrawn: { tone: 'neutral', Icon: PauseCircle, label: 'Withdrawn' },
  graduated: { tone: 'neutral', Icon: CheckCircle2, label: 'Graduated' },
  suspended: { tone: 'red', Icon: PauseCircle, label: 'Suspended' },
  closed: { tone: 'neutral', Icon: XCircle, label: 'Closed' },
};

/** @param {{ status: string }} props */
export function StatusChip({ status }) {
  const s = STATUS[status] ?? { tone: 'neutral', Icon: CircleDashed, label: status };
  return (
    <Tag tone={/** @type {any} */ (s.tone)}>
      <s.Icon aria-hidden="true" className="size-3.5" />
      {s.label}
    </Tag>
  );
}

/** @param {{ person: any, size?: 'sm'|'md'|'lg' }} props */
export function Avatar({ person, size = 'md' }) {
  const sizes = { sm: 'size-7 text-[11px]', md: 'size-9 text-label', lg: 'size-14 text-h3' };
  return (
    <span
      aria-hidden="true"
      className={cx(
        'inline-flex shrink-0 items-center justify-center rounded-full bg-navy-100 font-semibold text-navy-800',
        sizes[size],
      )}
    >
      {initials(person)}
    </span>
  );
}

/** @param {{ items: { label: string, value: any, mono?: boolean }[], columns?: 1|2|3 }} props */
export function DescriptionList({ items, columns = 2 }) {
  const cols = { 1: 'sm:grid-cols-1', 2: 'sm:grid-cols-2', 3: 'sm:grid-cols-3' };
  return (
    <dl className={cx('grid grid-cols-1 gap-x-6 gap-y-4', cols[columns])}>
      {items.map((i) => (
        <div key={i.label} className="flex flex-col gap-0.5">
          <dt className="text-label font-medium text-text-muted">{i.label}</dt>
          <dd className={cx('text-body text-text', i.mono && 'font-mono text-body-sm')}>{i.value ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

/** @param {{ label: string, value: any, hint?: string, href?: string }} props */
export function KPI({ label, value, hint }) {
  return (
    <div className="flex flex-col gap-1 rounded-lg border border-border bg-surface p-4">
      <span className="text-label font-medium text-text-muted">{label}</span>
      <span className="text-display font-semibold text-text">{value}</span>
      {hint ? <span className="text-body-sm text-text-subtle">{hint}</span> : null}
    </div>
  );
}

/** @param {{ title?: string, actions?: any, children: any, className?: string, padded?: boolean }} props */
export function Panel({ title, actions, children, className, padded = true }) {
  return (
    <section className={cx('rounded-lg border border-border bg-surface', className)}>
      {title || actions ? (
        <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
          {title ? <h2 className="text-h3 font-semibold">{title}</h2> : <span />}
          {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
        </header>
      ) : null}
      <div className={padded ? 'p-4' : ''}>{children}</div>
    </section>
  );
}
