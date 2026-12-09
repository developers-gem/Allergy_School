import { formatDate } from '../../lib/format.js';
import { ClinicalChip } from './labels.jsx';

const dateOnly = (d) => (d ? formatDate(`${String(d).slice(0, 10)}T12:00:00Z`, 'UTC') : '—');

/**
 * Read-only plan text as approved (or as drafted, for clinical staff). Paragraph ids are kept as
 * element ids so a paragraph can be referenced exactly.
 * @param {{ version: any, showStatus?: boolean, compact?: boolean }} props
 */
export function PlanView({ version: v, showStatus = true }) {
  const meds = v.structured?.medications ?? [];
  const physician = v.structured?.physician;
  return (
    <article className="flex flex-col gap-5" aria-label={`Emergency plan version ${v.versionNumber}`}>
      <header className="flex flex-wrap items-center gap-3">
        <h3 className="text-h3 font-semibold">Version {v.versionNumber}</h3>
        {showStatus ? <ClinicalChip status={v.status} /> : null}
      </header>
      {v.status === 'expired' ? (
        <p className="rounded-md border border-red-700/40 bg-red-50 px-3 py-2 text-body-sm font-medium text-red-700">
          This plan passed its review date on {dateOnly(v.reviewDate)}. It is the most recent plan a clinician
          signed. Contact the school nurse about an updated plan.
        </p>
      ) : null}
      {v.approvingAuthority?.name ? (
        <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-body-sm sm:grid-cols-3">
          <div>
            <dt className="text-text-muted">Signed by</dt>
            <dd className="font-medium">
              {v.approvingAuthority.name}
              {v.approvingAuthority.credential ? `, ${v.approvingAuthority.credential}` : ''}
              {v.approvingAuthority.organization ? ` · ${v.approvingAuthority.organization}` : ''}
            </dd>
          </div>
          <div>
            <dt className="text-text-muted">Approved</dt>
            <dd className="font-medium">{dateOnly(v.approvalDate)}</dd>
          </div>
          <div>
            <dt className="text-text-muted">Review by</dt>
            <dd className="font-medium">{dateOnly(v.reviewDate)}</dd>
          </div>
        </dl>
      ) : null}
      {v.content.sections.map((s) => (
        <section key={s.key} className="flex flex-col gap-2 break-inside-avoid">
          <h4 className="text-label font-semibold tracking-[0.04em] uppercase">{s.title}</h4>
          {s.paragraphs.map((p) => (
            <p key={p.pid} id={p.pid} className="text-body whitespace-pre-wrap">
              {p.text}
            </p>
          ))}
        </section>
      ))}
      {meds.length ? (
        <section className="flex flex-col gap-2 break-inside-avoid">
          <h4 className="text-label font-semibold tracking-[0.04em] uppercase">Medication</h4>
          <ul className="flex flex-col gap-1">
            {meds.map((m, i) => (
              <li key={i}>
                <span className="font-medium">{m.name}</span>
                {[m.dose, m.route].filter(Boolean).length
                  ? ` — ${[m.dose, m.route].filter(Boolean).join(', ')}`
                  : ''}
                {m.location ? (
                  <span className="block text-body-sm text-text-muted">Kept at: {m.location}</span>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {physician?.name ? (
        <p className="text-body-sm text-text-muted">
          Physician: {physician.name}
          {physician.organization ? `, ${physician.organization}` : ''}
          {physician.phone ? ` · ${physician.phone}` : ''}
        </p>
      ) : null}
    </article>
  );
}
