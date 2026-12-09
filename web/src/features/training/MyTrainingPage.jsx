import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { BookOpenCheck } from 'lucide-react';
import { api } from '../../lib/api.js';
import { useSchool } from '../../lib/school.jsx';
import {
  DataTable,
  EmptyState,
  PageHeader,
  Panel,
  QueryState,
  TableSkeleton,
} from '../../components/ui/index.js';
import { CATEGORY_LABEL, TrainingStatus, dayLabel } from './labels.jsx';

/** A staff member's courses: assigned ones with due dates, and published courses for their role. */
export function MyTrainingPage() {
  const { school, base } = useSchool();
  const mine = useQuery({
    queryKey: ['training', school.id, 'mine'],
    queryFn: () => api(`/schools/${school.id}/training/mine`),
  });
  const records = useQuery({
    queryKey: ['training', school.id, 'my-completions'],
    queryFn: () => api(`/schools/${school.id}/training/completions/mine`),
  });
  return (
    <>
      <PageHeader title="My training" description="Courses assigned to you or recommended for your role." />
      <Panel padded={false}>
        <QueryState
          query={mine}
          loading={<TableSkeleton label="Loading your training" />}
          empty={(d) => d.length === 0}
          emptyState={<EmptyState icon={BookOpenCheck} title="No training for you yet" />}
        >
          {(d) => (
            <DataTable
              caption="Your courses"
              rows={d}
              rowKey={(r) => r.course.id}
              columns={[
                {
                  key: 'course',
                  header: 'Course',
                  render: (r) => (
                    <Link
                      className="font-medium text-navy-800 underline"
                      to={`${base}/training/courses/${r.course.id}`}
                    >
                      {r.course.title}
                    </Link>
                  ),
                },
                {
                  key: 'category',
                  header: 'Topic',
                  render: (r) => CATEGORY_LABEL[r.course.category] ?? r.course.category,
                },
                {
                  key: 'length',
                  header: 'Length',
                  render: (r) => `${r.course.moduleCount} modules · ${r.course.minutes} min`,
                },
                {
                  key: 'due',
                  header: 'Due',
                  render: (r) => (r.assigned ? dayLabel(r.dueDate) : 'Not assigned'),
                },
                { key: 'status', header: 'Status', render: (r) => <TrainingStatus status={r.status} /> },
                {
                  key: 'record',
                  header: 'Record',
                  render: (r) =>
                    r.completion ? (
                      <Link className="underline" to={`${base}/training/completions/${r.completion.id}`}>
                        {r.completion.recordNumber}
                      </Link>
                    ) : (
                      '—'
                    ),
                },
              ]}
            />
          )}
        </QueryState>
      </Panel>
      <Panel title="Your completion records" padded={false}>
        <QueryState
          query={records}
          loading={<TableSkeleton rows={2} label="Loading your records" />}
          empty={(d) => d.length === 0}
          emptyState={<p className="px-5 py-4 text-body-sm text-text-muted">No completed courses yet.</p>}
        >
          {(d) => (
            <ul className="divide-y divide-border">
              {d.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                  <Link className="font-mono underline" to={`${base}/training/completions/${c.id}`}>
                    {c.recordNumber}
                  </Link>
                  <span className="flex-1">{c.courseTitle}</span>
                  <span className="text-body-sm text-text-muted">
                    {c.voided ? 'Voided' : `Completed ${dayLabel(c.completedOn)}`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </QueryState>
      </Panel>
    </>
  );
}
