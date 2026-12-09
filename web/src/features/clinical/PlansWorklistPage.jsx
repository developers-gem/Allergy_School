import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { ClipboardCheck } from 'lucide-react';
import { api } from '../../lib/api.js';
import { formatDate, formatDateTime, personName } from '../../lib/format.js';
import { useSchool } from '../../lib/school.jsx';
import { DataTable, EmptyState, PageHeader, Panel, QueryState } from '../../components/ui/index.js';
import { keys } from './hooks.js';
import { ClinicalChip } from './labels.jsx';

const day = (d) => (d ? formatDate(`${String(d).slice(0, 10)}T12:00:00Z`, 'UTC') : '—');

/** Plans that need attention: drafts in progress, due for review within 30 days, or expired. */
export function PlansWorklistPage() {
  const { school, base } = useSchool();
  const navigate = useNavigate();
  const list = useQuery({
    queryKey: keys.worklist(school.id),
    queryFn: () => api(`/schools/${school.id}/plans/worklist`),
  });
  const open = (r) => navigate(`${base}/students/${r.student.id}/plan`);
  return (
    <>
      <PageHeader
        title="Emergency plans"
        description="Drafts waiting to be finished or approved, and plans that need review."
      />
      <QueryState query={list}>
        {(d) => (
          <>
            <Panel title="In progress" padded={false}>
              {d.inProgress.length ? (
                <DataTable
                  caption="Plans in progress"
                  rows={d.inProgress}
                  rowKey={(r) => r.versionId}
                  rowLabel={(r) => `Open plan for ${personName(r.student)}`}
                  onRowClick={open}
                  columns={[
                    { key: 'student', header: 'Student', render: (r) => personName(r.student) },
                    { key: 'v', header: 'Version', render: (r) => r.versionNumber },
                    {
                      key: 'status',
                      header: 'Status',
                      render: (r) => (
                        <ClinicalChip
                          status={r.status}
                          label={r.status === 'submitted' ? 'Waiting for approval' : undefined}
                        />
                      ),
                    },
                    {
                      key: 'at',
                      header: 'Last edited',
                      render: (r) => formatDateTime(r.updatedAt, school.timezone),
                    },
                  ]}
                />
              ) : (
                <EmptyState icon={ClipboardCheck} title="No drafts in progress" />
              )}
            </Panel>
            <Panel title="Review due or expired" padded={false}>
              {d.review.length ? (
                <DataTable
                  caption="Plans due for review"
                  rows={d.review}
                  rowKey={(r) => r.planId}
                  rowLabel={(r) => `Open plan for ${personName(r.student)}`}
                  onRowClick={open}
                  columns={[
                    { key: 'student', header: 'Student', render: (r) => personName(r.student) },
                    {
                      key: 'status',
                      header: 'Status',
                      render: (r) => (
                        <ClinicalChip
                          status={r.status}
                          label={r.status === 'approved' ? 'Review soon' : undefined}
                        />
                      ),
                    },
                    { key: 'due', header: 'Review by', render: (r) => day(r.nextReviewDate) },
                  ]}
                />
              ) : (
                <EmptyState icon={ClipboardCheck} title="No plans due for review in the next 30 days" />
              )}
            </Panel>
          </>
        )}
      </QueryState>
    </>
  );
}
