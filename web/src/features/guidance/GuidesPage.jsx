import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { BookHeart, Plus } from 'lucide-react';
import { guideCreateSchema } from '@allergy-school/shared';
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
import { GUIDE_STATUS, StatusTag, useAction } from '../operations/common.jsx';

/** Emergency guides: the approved plan, sorted into quick-read sections. Staff acknowledge each one. */
export function GuidesPage() {
  const { school, can, base } = useSchool();
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [params] = useSearchParams();
  const studentId = params.get('studentId') ?? undefined;
  const query = { status: status || undefined, studentId, page, limit: 25 };
  const list = useQuery({
    queryKey: ['guides', school.id, query],
    queryFn: () => api(`/schools/${school.id}/emergency-guides`, { query, raw: true }),
    placeholderData: (prev) => prev,
  });
  return (
    <>
      <PageHeader
        title="Emergency guides"
        description="Each guide is the student's approved emergency plan, word for word, arranged for a quick read. The nurse approves it; staff confirm they have read it."
        actions={
          can('guide.generate') ? (
            <Button icon={Plus} onClick={() => setCreating(true)}>
              New guide
            </Button>
          ) : null
        }
      />
      <Panel padded={false}>
        {can('guide.generate') || can('plan.approve') ? (
          <div className="flex flex-wrap items-end gap-3 border-b border-border px-4 py-3">
            <FormField label="Status">
              <Select
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">Drafts and approved</option>
                {Object.entries(GUIDE_STATUS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </Select>
            </FormField>
          </div>
        ) : null}
        <QueryState
          query={list}
          loading={<TableSkeleton label="Loading guides" />}
          empty={(d) => d.data.length === 0}
          emptyState={<EmptyState icon={BookHeart} title="No guides yet" />}
        >
          {(d) => (
            <>
              <DataTable
                caption="Emergency guides"
                rows={d.data}
                columns={[
                  {
                    key: 'student',
                    header: 'Student',
                    render: (r) => (
                      <Link className="font-medium text-navy-800 underline" to={`${base}/guides/${r.id}`}>
                        {r.student.name}
                      </Link>
                    ),
                  },
                  {
                    key: 'status',
                    header: 'Status',
                    render: (r) => <StatusTag map={GUIDE_STATUS} value={r.status} />,
                  },
                  {
                    key: 'approved',
                    header: 'Approved',
                    render: (r) => (r.approvedAt ? formatDateTime(r.approvedAt, school.timezone) : '—'),
                  },
                  {
                    key: 'mine',
                    header: 'You',
                    render: (r) =>
                      r.status !== 'approved' ? (
                        '—'
                      ) : r.acknowledgedAt ? (
                        <Tag tone="teal">Read</Tag>
                      ) : (
                        <Tag tone="amber">Please read</Tag>
                      ),
                  },
                ]}
              />
              <Pagination meta={d.meta} onPage={setPage} noun="guides" />
            </>
          )}
        </QueryState>
      </Panel>
      {can('guide.generate') ? (
        <CreateGuideDrawer open={creating} onClose={() => setCreating(false)} />
      ) : null}
    </>
  );
}

function CreateGuideDrawer({ open, onClose }) {
  const { school, base } = useSchool();
  const navigate = useNavigate();
  const [student, setStudent] = useState(/** @type {{ id: string, label: string }[]} */ ([]));
  const [useAi, setUseAi] = useState(true);
  const { run, busy, errors, error } = useAction();
  const create = async () => {
    const out = await run(
      guideCreateSchema,
      { studentId: student[0]?.id, useAi },
      (body) => api(`/schools/${school.id}/emergency-guides`, { method: 'POST', body }),
      'Guide drafted',
    );
    if (out) navigate(`${base}/guides/${out.guide.id}`, { state: { aiStatus: out.aiStatus } });
  };
  return (
    <Drawer
      open={open}
      onOpenChange={(o) => (o ? null : onClose())}
      title="New emergency guide"
      footer={
        <Button loading={busy} onClick={create}>
          Draft guide
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        {error && !errors.studentId ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
        <FormField label="Student" required error={errors.studentId}>
          <StudentPicker schoolId={school.id} value={student} onChange={setStudent} max={1} />
        </FormField>
        <Checkbox
          label="Let AI suggest the sections"
          description="AI only sorts the plan's own paragraphs; it cannot add or change words. You check every section before approval."
          checked={useAi}
          onCheckedChange={setUseAi}
        />
        <p className="text-body-sm text-text-muted">The guide is built from the current approved plan.</p>
      </div>
    </Drawer>
  );
}
