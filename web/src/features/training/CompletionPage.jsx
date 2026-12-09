import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { api } from '../../lib/api.js';
import { formatDateTime } from '../../lib/format.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Breadcrumbs,
  Button,
  DescriptionList,
  ErrorState,
  InlineAlert,
  PageHeader,
  Panel,
  Skeleton,
} from '../../components/ui/index.js';
import { dayLabel } from './labels.jsx';

/** A training completion record. Records are permanent; a manager can only void one, with a reason. */
export function CompletionPage() {
  const { completionId = '' } = useParams();
  const { school, base, can } = useSchool();
  const q = useQuery({
    queryKey: ['training', school.id, 'completion', completionId],
    queryFn: () => api(`/schools/${school.id}/training/completions/${completionId}`),
  });
  const back = can('training.manage')
    ? { label: 'Training compliance', to: `${base}/training/manage/compliance` }
    : { label: 'My training', to: `${base}/training` };
  if (q.isPending) return <Skeleton className="h-64" />;
  if (q.isError)
    return (
      <>
        <Breadcrumbs items={[back, { label: 'Record' }]} />
        <ErrorState
          title={
            /** @type {any} */ (q.error).status === 404 ? 'Record not found' : 'This could not be loaded'
          }
          error={q.error}
        />
      </>
    );
  const c = q.data;
  return (
    <>
      <PageHeader
        breadcrumbs={<Breadcrumbs items={[back, { label: c.recordNumber }]} />}
        title={`Completion record ${c.recordNumber}`}
        description={school.name}
        actions={
          <Button variant="secondary" icon={Printer} onClick={() => window.print()}>
            Print
          </Button>
        }
      />
      {c.voided ? (
        <InlineAlert tone="warning" title="This record was voided">
          {c.voidReason} ({formatDateTime(c.voidedAt, school.timezone)})
        </InlineAlert>
      ) : null}
      <Panel>
        <DescriptionList
          items={[
            { label: 'Record number', value: c.recordNumber },
            { label: 'Completed by', value: c.userName || 'You' },
            { label: 'Course', value: `${c.courseTitle} (version ${c.courseVersion})` },
            { label: 'Score', value: `${c.score}%` },
            { label: 'Completed', value: dayLabel(c.completedOn) },
            { label: 'Valid until', value: c.expiresOn ? dayLabel(c.expiresOn) : 'Does not expire' },
          ]}
        />
        <p className="mt-4 text-body-sm text-text-muted">
          This record cannot be edited. It confirms completion of school training; it is not a professional
          certification.
        </p>
      </Panel>
    </>
  );
}
