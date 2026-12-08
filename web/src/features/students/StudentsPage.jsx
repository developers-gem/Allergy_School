import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { GraduationCap, Plus } from 'lucide-react';
import { ENROLLMENT_STATUSES, GRADES } from '@allergy-school/shared';
import { gradeLabel, humanize, personName } from '../../lib/format.js';
import { usePaged } from '../../lib/queries.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Button,
  DataTable,
  EmptyState,
  InlineAlert,
  PageHeader,
  Pagination,
  Panel,
  QueryState,
  SearchInput,
  Select,
  StatusChip,
  useToast,
} from '../../components/ui/index.js';
import { useStructure } from '../people/hooks.js';
import { StudentFormDrawer } from './StudentForm.jsx';

export function StudentsPage() {
  const { school, can, base } = useSchool();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [text, setText] = useState(params.get('q') ?? '');
  const classrooms = useStructure(school.id, 'classrooms');
  const filters = {
    q: params.get('q') || undefined,
    classroomId: params.get('classroomId') || undefined,
    grade: params.get('grade') || undefined,
    enrollmentStatus: params.get('status') ?? 'enrolled',
    page: Number(params.get('page') ?? 1),
    limit: 25,
  };
  if (filters.enrollmentStatus === 'all') filters.enrollmentStatus = undefined;
  const query = usePaged(['students', school.id], `/schools/${school.id}/students`, filters);

  const setParam = (k, v) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    if (k !== 'page') next.delete('page');
    setParams(next, { replace: true });
  };
  useEffect(() => {
    const t = setTimeout(() => {
      if ((params.get('q') ?? '') !== text.trim()) setParam('q', text.trim());
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  const creating = params.get('new') === '1' && can('student.write');
  const filtered = Boolean(filters.q || filters.classroomId || filters.grade);
  const columns = [
    { key: 'name', header: 'Name', render: (s) => personName(s) },
    {
      key: 'studentNumber',
      header: 'Number',
      render: (s) => <span className="font-mono">{s.studentNumber}</span>,
    },
    { key: 'grade', header: 'Grade', render: (s) => gradeLabel(s.grade) },
    { key: 'classroomName', header: 'Classroom', render: (s) => s.classroomName ?? '—' },
    {
      key: 'enrollmentStatus',
      header: 'Enrollment',
      render: (s) => <StatusChip status={s.enrollmentStatus} />,
    },
  ];

  return (
    <>
      <PageHeader
        title="Students"
        description={
          query.data?.meta?.scope === 'assigned'
            ? 'Students in the classrooms and groups you are assigned to.'
            : 'Every student record in the school.'
        }
        actions={
          can('student.write') ? (
            <Button icon={Plus} onClick={() => setParam('new', '1')}>
              Add student
            </Button>
          ) : null
        }
      />
      <Panel padded={false}>
        <div className="flex flex-wrap gap-3 border-b border-border p-4">
          <SearchInput
            label="Search by name or student number"
            className="min-w-64 flex-1"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <Select
            aria-label="Classroom"
            className="w-48"
            value={params.get('classroomId') ?? ''}
            onChange={(e) => setParam('classroomId', e.target.value)}
          >
            <option value="">All classrooms</option>
            {(classrooms.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Grade"
            className="w-40"
            value={params.get('grade') ?? ''}
            onChange={(e) => setParam('grade', e.target.value)}
          >
            <option value="">All grades</option>
            {GRADES.map((g) => (
              <option key={g} value={g}>
                {gradeLabel(g)}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Enrollment"
            className="w-40"
            value={params.get('status') ?? 'enrolled'}
            onChange={(e) => setParam('status', e.target.value)}
          >
            {ENROLLMENT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
            <option value="all">All</option>
          </Select>
        </div>
        {query.data?.meta?.scope === 'assigned' && query.data.meta.total === 0 && !filtered ? (
          <InlineAlert tone="info" className="m-4" title="No students assigned to you yet">
            An administrator assigns you to classrooms or groups. You will then see those students here.
          </InlineAlert>
        ) : null}
        <QueryState
          query={query}
          empty={(d) => d.data.length === 0}
          emptyState={
            <EmptyState
              icon={GraduationCap}
              title={filtered ? 'No students match these filters' : 'No students yet'}
              description={
                !filtered && can('student.write')
                  ? 'Add students one at a time. Bulk import arrives in a later release.'
                  : undefined
              }
              action={
                !filtered && can('student.write') ? (
                  <Button icon={Plus} onClick={() => setParam('new', '1')}>
                    Add student
                  </Button>
                ) : null
              }
            />
          }
        >
          {(d) => (
            <>
              <DataTable
                caption="Students"
                columns={columns}
                rows={d.data}
                onRowClick={(s) => navigate(`${base}/students/${s.id}`)}
                rowLabel={(s) => `Open ${personName(s)}`}
              />
              <Pagination meta={d.meta} onPage={(p) => setParam('page', String(p))} noun="students" />
            </>
          )}
        </QueryState>
      </Panel>
      {creating ? (
        <StudentFormDrawer
          onClose={() => setParam('new', '')}
          onSaved={async (s) => {
            await qc.invalidateQueries({ queryKey: ['students', school.id] });
            await qc.invalidateQueries({ queryKey: ['count', 'students', school.id] });
            toast('Student added');
            navigate(`${base}/students/${s.id}`);
          }}
        />
      ) : null}
    </>
  );
}
