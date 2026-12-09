import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { MessageSquareQuote } from 'lucide-react';
import { staffQuestionCreateSchema } from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { formatDateTime } from '../../lib/format.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Button,
  DataTable,
  EmptyState,
  FormField,
  InlineAlert,
  PageHeader,
  Pagination,
  Panel,
  QueryState,
  TableSkeleton,
  TextArea,
} from '../../components/ui/index.js';
import { StudentPicker } from '../students/StudentPicker.jsx';
import { QUESTION_STATUS, StatusTag, useAction } from '../operations/common.jsx';

/**
 * Staff ask a question about a student's approved plan. The answer is an unreviewed AI draft quoting
 * the plan; the asker can send it to the nurse, whose answer is the one to rely on.
 */
export function PlanAssistantPage() {
  const { school, can, base } = useSchool();
  const navigate = useNavigate();
  const [student, setStudent] = useState(/** @type {{ id: string, label: string }[]} */ ([]));
  const [question, setQuestion] = useState('');
  const { run, busy, errors, error } = useAction();
  const ask = async () => {
    const out = await run(staffQuestionCreateSchema, { studentId: student[0]?.id, question }, (body) =>
      api(`/schools/${school.id}/staff-plan-questions`, { method: 'POST', body }),
    );
    if (out) navigate(`${base}/plan-assistant/${out.question.id}`, { state: { aiStatus: out.aiStatus } });
  };
  return (
    <>
      <PageHeader
        title="Plan assistant"
        description="Ask what a student's approved emergency plan says. Answers quote the plan and are drafts until the nurse reviews them."
      />
      <div className="flex flex-col gap-4">
        <InlineAlert tone="warning" title="In an emergency, do not use this page">
          Follow the approved plan on the emergency screen and call for help. The assistant is switched off
          for a student while an emergency is active.
        </InlineAlert>
        <Panel title="Ask a question">
          <div className="flex flex-col gap-4">
            {error && error.code === 'INCIDENT_ACTIVE' ? (
              <InlineAlert tone="danger" title="An emergency is active for this student">
                {error.message}
              </InlineAlert>
            ) : error && !errors.studentId && !errors.question ? (
              <InlineAlert tone="danger">{error.message}</InlineAlert>
            ) : null}
            <FormField label="Student" required error={errors.studentId}>
              <StudentPicker schoolId={school.id} value={student} onChange={setStudent} max={1} />
            </FormField>
            <FormField
              label="Your question"
              required
              error={errors.question}
              hint="For example: where is the auto-injector kept on trips?"
            >
              <TextArea
                rows={3}
                value={question}
                maxLength={2000}
                onChange={(e) => setQuestion(e.target.value)}
              />
            </FormField>
            <div>
              <Button loading={busy} onClick={ask}>
                Ask
              </Button>
            </div>
          </div>
        </Panel>
        <QuestionList scope="mine" title="Your questions" />
        {can('staffPlanQuestion.approve') ? (
          <QuestionList scope="review" title="Questions for the nurse" />
        ) : null}
      </div>
    </>
  );
}

function QuestionList({ scope, title }) {
  const { school, base } = useSchool();
  const [page, setPage] = useState(1);
  const query = { scope, page, limit: 10 };
  const list = useQuery({
    queryKey: ['staff-questions', school.id, query],
    queryFn: () => api(`/schools/${school.id}/staff-plan-questions`, { query, raw: true }),
    placeholderData: (prev) => prev,
  });
  return (
    <Panel title={title} padded={false}>
      <QueryState
        query={list}
        loading={<TableSkeleton label={`Loading ${title.toLowerCase()}`} />}
        empty={(d) => d.data.length === 0}
        emptyState={<EmptyState icon={MessageSquareQuote} title="Nothing here yet" />}
      >
        {(d) => (
          <>
            <DataTable
              caption={title}
              rows={d.data}
              columns={[
                {
                  key: 'q',
                  header: 'Question',
                  render: (r) => (
                    <Link className="text-navy-800 underline" to={`${base}/plan-assistant/${r.id}`}>
                      {r.question.length > 80 ? `${r.question.slice(0, 80)}…` : r.question}
                    </Link>
                  ),
                },
                { key: 'student', header: 'Student', render: (r) => r.student.name },
                {
                  key: 'status',
                  header: 'Status',
                  render: (r) => <StatusTag map={QUESTION_STATUS} value={r.status} />,
                },
                { key: 'at', header: 'Asked', render: (r) => formatDateTime(r.createdAt, school.timezone) },
              ]}
            />
            <Pagination meta={d.meta} onPage={setPage} noun="questions" />
          </>
        )}
      </QueryState>
    </Panel>
  );
}
