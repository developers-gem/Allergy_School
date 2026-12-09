import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { Megaphone, Plus } from 'lucide-react';
import { BRIEFING_ROLES, briefingCreateSchema } from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { formatDateTime } from '../../lib/format.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Button,
  Checkbox,
  DataTable,
  Drawer,
  EmptyState,
  FormField,
  InlineAlert,
  PageHeader,
  Pagination,
  Panel,
  QueryState,
  Select,
  TableSkeleton,
  Tag,
} from '../../components/ui/index.js';
import { StudentPicker } from '../students/StudentPicker.jsx';
import { BRIEFING_STATUS, StatusTag, useAction } from '../operations/common.jsx';

/** Staff briefings: the inbox for everyone who receives them, and the builder for the nurse. */
export function BriefingsPage() {
  const { can } = useSchool();
  const manage = can('briefing.generate') || can('briefing.approve');
  const [creating, setCreating] = useState(false);
  return (
    <>
      <PageHeader
        title="Staff briefings"
        description="Plan paragraphs chosen for a role, approved by the nurse and sent to the people who need them."
        actions={
          can('briefing.generate') ? (
            <Button icon={Plus} onClick={() => setCreating(true)}>
              New briefing
            </Button>
          ) : null
        }
      />
      <div className="flex flex-col gap-4">
        {can('briefing.receive') ? <Inbox /> : null}
        {manage ? <Manage /> : null}
      </div>
      {can('briefing.generate') ? (
        <CreateBriefingDrawer open={creating} onClose={() => setCreating(false)} />
      ) : null}
    </>
  );
}

function Inbox() {
  const { school, base } = useSchool();
  const [page, setPage] = useState(1);
  const list = useQuery({
    queryKey: ['briefings', school.id, 'inbox', page],
    queryFn: () =>
      api(`/schools/${school.id}/staff-briefings/inbox`, { query: { page, limit: 10 }, raw: true }),
    placeholderData: (prev) => prev,
  });
  return (
    <Panel title="Sent to you" padded={false}>
      <QueryState
        query={list}
        loading={<TableSkeleton label="Loading your briefings" />}
        empty={(d) => d.data.length === 0}
        emptyState={<EmptyState icon={Megaphone} title="No briefings for you" />}
      >
        {(d) => (
          <>
            <DataTable
              caption="Briefings sent to you"
              rows={d.data}
              columns={[
                {
                  key: 'student',
                  header: 'Student',
                  render: (r) => (
                    <Link className="font-medium text-navy-800 underline" to={`${base}/briefings/${r.id}`}>
                      {r.student.name}
                    </Link>
                  ),
                },
                { key: 'role', header: 'For', render: (r) => r.targetRole },
                {
                  key: 'sent',
                  header: 'Sent',
                  render: (r) => (r.deliveredAt ? formatDateTime(r.deliveredAt, school.timezone) : '—'),
                },
                {
                  key: 'ack',
                  header: 'You',
                  render: (r) =>
                    r.acknowledgedAt ? (
                      <Tag tone="teal">Acknowledged</Tag>
                    ) : (
                      <Tag tone="amber">Please read</Tag>
                    ),
                },
              ]}
            />
            <Pagination meta={d.meta} onPage={setPage} noun="briefings" />
          </>
        )}
      </QueryState>
    </Panel>
  );
}

function Manage() {
  const { school, base } = useSchool();
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const query = { status: status || undefined, page, limit: 25 };
  const list = useQuery({
    queryKey: ['briefings', school.id, 'manage', query],
    queryFn: () => api(`/schools/${school.id}/staff-briefings`, { query, raw: true }),
    placeholderData: (prev) => prev,
  });
  return (
    <Panel title="All briefings" padded={false}>
      <div className="flex flex-wrap items-end gap-3 border-b border-border px-4 py-3">
        <FormField label="Status">
          <Select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All current</option>
            {Object.entries(BRIEFING_STATUS).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </Select>
        </FormField>
      </div>
      <QueryState
        query={list}
        loading={<TableSkeleton label="Loading briefings" />}
        empty={(d) => d.data.length === 0}
        emptyState={<EmptyState icon={Megaphone} title="No briefings yet" />}
      >
        {(d) => (
          <>
            <DataTable
              caption="Staff briefings"
              rows={d.data}
              columns={[
                {
                  key: 'student',
                  header: 'Student',
                  render: (r) => (
                    <Link className="font-medium text-navy-800 underline" to={`${base}/briefings/${r.id}`}>
                      {r.student.name}
                    </Link>
                  ),
                },
                { key: 'role', header: 'For', render: (r) => r.targetRole },
                {
                  key: 'status',
                  header: 'Status',
                  render: (r) => <StatusTag map={BRIEFING_STATUS} value={r.status} />,
                },
                {
                  key: 'acks',
                  header: 'Acknowledged',
                  render: (r) => (r.recipientCount ? `${r.acknowledgedCount} of ${r.recipientCount}` : '—'),
                },
              ]}
            />
            <Pagination meta={d.meta} onPage={setPage} noun="briefings" />
          </>
        )}
      </QueryState>
    </Panel>
  );
}

function CreateBriefingDrawer({ open, onClose }) {
  const { school, base } = useSchool();
  const navigate = useNavigate();
  const [student, setStudent] = useState(/** @type {{ id: string, label: string }[]} */ ([]));
  const [targetRole, setTargetRole] = useState('');
  const [useAi, setUseAi] = useState(true);
  const { run, busy, errors, error } = useAction();
  const create = async () => {
    const out = await run(
      briefingCreateSchema,
      { studentId: student[0]?.id, targetRole, useAi },
      (body) => api(`/schools/${school.id}/staff-briefings`, { method: 'POST', body }),
      'Briefing drafted',
    );
    if (out) navigate(`${base}/briefings/${out.briefing.id}`, { state: { aiStatus: out.aiStatus } });
  };
  return (
    <Drawer
      open={open}
      onOpenChange={(o) => (o ? null : onClose())}
      title="New staff briefing"
      footer={
        <Button loading={busy} onClick={create}>
          Draft briefing
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        {error && !errors.studentId && !errors.targetRole ? (
          <InlineAlert tone="danger">{error.message}</InlineAlert>
        ) : null}
        <FormField label="Student" required error={errors.studentId}>
          <StudentPicker schoolId={school.id} value={student} onChange={setStudent} max={1} />
        </FormField>
        <FormField label="Role" required error={errors.targetRole}>
          <Select value={targetRole} onChange={(e) => setTargetRole(e.target.value)}>
            <option value="">Choose a role</option>
            {BRIEFING_ROLES.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </Select>
        </FormField>
        <Checkbox
          label="Let AI suggest how each paragraph applies to this role"
          description="AI only labels the plan's own paragraphs. You check every label before approving."
          checked={useAi}
          onCheckedChange={setUseAi}
        />
      </div>
    </Drawer>
  );
}
