import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api.js';
import { formatDate, formatDateTime } from '../../lib/format.js';
import { useSchool } from '../../lib/school.jsx';
import { Panel, QueryState, Skeleton, Tag } from '../../components/ui/index.js';

/**
 * What a family sees about incidents: that one was recorded, whether the school has finished its
 * review, and only the summary and updates the nurse chose to share.
 */
export function FamilyIncidentsPanel({ studentId }) {
  const { school } = useSchool();
  const q = useQuery({
    queryKey: ['incidents', school.id, 'family', studentId],
    queryFn: () => api(`/schools/${school.id}/family/students/${studentId}/incidents`),
  });
  return (
    <Panel title="Incidents at school">
      <QueryState query={q} loading={<Skeleton className="h-16" />}>
        {(rows) =>
          rows.length ? (
            <ul className="flex flex-col gap-4">
              {rows.map((i) => (
                <li key={i.id} className="flex flex-col gap-2">
                  <article aria-labelledby={`incident-${i.id}`} className="flex flex-col gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 id={`incident-${i.id}`} className="font-semibold">
                        Incident on {formatDate(i.occurredAt, school.timezone)}
                      </h3>
                      <Tag tone={i.status === 'reviewed' ? 'teal' : 'amber'}>
                        {i.status === 'reviewed' ? 'Reviewed by the school' : 'The school is reviewing it'}
                      </Tag>
                    </div>
                    {i.summary ? (
                      <section
                        aria-label="Summary from the school"
                        className="rounded-md border-l-4 border-teal-700 bg-teal-50 p-3"
                      >
                        <p className="text-body-sm font-semibold">Summary from the school</p>
                        <p className="whitespace-pre-wrap">{i.summary}</p>
                      </section>
                    ) : i.status === 'reviewed' ? (
                      <p className="text-text-muted">
                        The school did not add a written summary. Contact the school with any questions.
                      </p>
                    ) : (
                      <p className="text-text-muted">
                        The school will contact you and may share a summary here.
                      </p>
                    )}
                    {i.updates.map((u) => (
                      <p key={u.createdAt} className="border-l-4 border-border-strong pl-3">
                        <span className="text-body-sm text-text-muted">
                          Update {formatDateTime(u.createdAt, school.timezone)}:{' '}
                        </span>
                        {u.text}
                      </p>
                    ))}
                  </article>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-text-muted">No incidents have been recorded.</p>
          )
        }
      </QueryState>
    </Panel>
  );
}
