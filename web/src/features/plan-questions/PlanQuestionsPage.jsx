import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { MessageCircleQuestion } from 'lucide-react';
import { api } from '../../lib/api.js';
import { formatDateTime, personName } from '../../lib/format.js';
import { useSchool } from '../../lib/school.jsx';
import {
  DataTable,
  EmptyState,
  FormField,
  PageHeader,
  Pagination,
  Panel,
  QueryState,
  Select,
  TableSkeleton,
  Tag,
} from '../../components/ui/index.js';

export const QUESTION_STATUS = {
  submitted: { label: 'New', tone: 'amber' },
  drafted: { label: 'Draft saved', tone: 'navy' },
  released: { label: 'Answered', tone: 'teal' },
  closed: { label: 'Closed', tone: 'neutral' },
};

/** Family questions about approved plans, oldest first, for students in the nurse's scope. */
export function PlanQuestionsPage() {
  const { school, base } = useSchool();
  const navigate = useNavigate();
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const query = { status: status || undefined, page, limit: 25 };
  const list = useQuery({
    queryKey: ['plan-questions', school.id, query],
    queryFn: () => api(`/schools/${school.id}/plan-questions`, { query, raw: true }),
    placeholderData: (prev) => prev,
  });
  return (
    <>
      <PageHeader
        title="Plan questions"
        description="Families’ questions about approved emergency plans. Answers reach the family only when you release them."
      />
      <Panel padded={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-border px-4 py-3">
          <FormField label="Status">
            <Select
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
            >
              <option value="">Waiting for an answer</option>
              <option value="released">Answered</option>
              <option value="closed">Closed</option>
            </Select>
          </FormField>
        </div>
        <QueryState
          query={list}
          loading={<TableSkeleton label="Loading questions" />}
          empty={(d) => d.data.length === 0}
          emptyState={<EmptyState icon={MessageCircleQuestion} title="No questions here" />}
        >
          {(d) => (
            <>
              <DataTable
                caption="Plan questions"
                rows={d.data}
                rowLabel={(q) => `Open question about ${q.student ? personName(q.student) : 'a student'}`}
                onRowClick={(q) => navigate(`${base}/plan-questions/${q.id}`)}
                columns={[
                  {
                    key: 'student',
                    header: 'Question about',
                    render: (q) => (q.student ? personName(q.student) : '—'),
                  },
                  {
                    key: 'question',
                    header: 'Question',
                    render: (q) => <span className="line-clamp-2">{q.question}</span>,
                  },
                  { key: 'asked', header: 'Asked by', render: (q) => q.askedBy.name },
                  {
                    key: 'when',
                    header: 'Received',
                    render: (q) => formatDateTime(q.createdAt, school.timezone),
                  },
                  {
                    key: 'status',
                    header: 'Status',
                    render: (q) => (
                      <Tag tone={/** @type {any} */ (QUESTION_STATUS[q.status].tone)}>
                        {QUESTION_STATUS[q.status].label}
                      </Tag>
                    ),
                  },
                ]}
              />
              <Pagination meta={d.meta} onPage={setPage} noun="questions" />
            </>
          )}
        </QueryState>
      </Panel>
    </>
  );
}
