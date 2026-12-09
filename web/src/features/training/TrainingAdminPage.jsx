import { useState } from 'react';
import { Link, Navigate, Route, Routes } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpenCheck, Plus } from 'lucide-react';
import {
  TRAINING_ASSIGNABLE_ROLES,
  assignmentInputSchema,
  completionVoidSchema,
} from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { serverFieldErrors, validate } from '../../lib/forms.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Button,
  ButtonLink,
  ConfirmDialog,
  DataTable,
  Drawer,
  EmptyState,
  FormField,
  InlineAlert,
  KPI,
  PageHeader,
  Panel,
  QueryState,
  RouteTabs,
  Select,
  TableSkeleton,
  Tag,
  TextArea,
  TextInput,
  useToast,
} from '../../components/ui/index.js';
import { isoDay } from '../cafeteria/hooks.js';
import { CourseEditorPage } from './CourseEditorPage.jsx';
import { CATEGORY_LABEL, ROLE_LABEL, TRAINING_STATUS, TrainingStatus, dayLabel } from './labels.jsx';

const COURSE_TONE = { draft: 'neutral', published: 'teal', archived: 'neutral' };
export const trainingKeys = { all: (schoolId) => ['training', schoolId] };

/** Training administration: courses, assignments and the compliance view. */
export function TrainingAdminPage() {
  return (
    <Routes>
      <Route path="courses/new" element={<CourseEditorPage />} />
      <Route path="courses/:courseId" element={<CourseEditorPage />} />
      <Route path="*" element={<AdminTabs />} />
    </Routes>
  );
}

function AdminTabs() {
  const { base } = useSchool();
  const tbase = `${base}/training/manage`;
  return (
    <>
      <PageHeader
        title="Training admin"
        description="Build courses, assign them by person or role, and see who is up to date."
        actions={
          <ButtonLink to={`${tbase}/courses/new`} icon={Plus}>
            New course
          </ButtonLink>
        }
      />
      <RouteTabs
        label="Training admin sections"
        tabs={[
          { to: tbase, label: 'Courses', end: true },
          { to: `${tbase}/assignments`, label: 'Assignments' },
          { to: `${tbase}/compliance`, label: 'Compliance' },
        ]}
      />
      <Routes>
        <Route index element={<CoursesTab />} />
        <Route path="assignments" element={<AssignmentsTab />} />
        <Route path="compliance" element={<ComplianceTab />} />
        <Route path="*" element={<Navigate to={tbase} replace />} />
      </Routes>
    </>
  );
}

function CoursesTab() {
  const { school, base } = useSchool();
  const qc = useQueryClient();
  const toast = useToast();
  const [error, setError] = useState(/** @type {any} */ (null));
  const courses = useQuery({
    queryKey: ['training', school.id, 'courses'],
    queryFn: () => api(`/schools/${school.id}/training/courses`, { query: { limit: 100 } }),
  });
  const setStatus = async (c, status) => {
    setError(null);
    try {
      await api(`/schools/${school.id}/training/courses/${c.id}/status`, {
        method: 'POST',
        body: { status },
      });
      await qc.invalidateQueries({ queryKey: trainingKeys.all(school.id) });
      toast(status === 'published' ? `“${c.title}” published` : `“${c.title}” archived`);
    } catch (e) {
      setError(e);
    }
  };
  return (
    <Panel padded={false}>
      {error ? (
        <div className="p-4">
          <InlineAlert tone="danger">{error.message}</InlineAlert>
        </div>
      ) : null}
      <QueryState
        query={courses}
        loading={<TableSkeleton label="Loading courses" />}
        empty={(d) => d.length === 0}
        emptyState={
          <EmptyState icon={BookOpenCheck} title="No courses yet" description="Create the first course." />
        }
      >
        {(d) => (
          <DataTable
            caption="Courses"
            rows={d}
            columns={[
              {
                key: 'title',
                header: 'Course',
                render: (c) => (
                  <Link
                    className="font-medium text-navy-800 underline"
                    to={`${base}/training/manage/courses/${c.id}`}
                  >
                    {c.title}
                  </Link>
                ),
              },
              { key: 'category', header: 'Topic', render: (c) => CATEGORY_LABEL[c.category] ?? c.category },
              {
                key: 'audience',
                header: 'Recommended for',
                render: (c) =>
                  c.audienceRoles.length ? c.audienceRoles.map((r) => ROLE_LABEL[r]).join(', ') : '—',
              },
              { key: 'version', header: 'Version', render: (c) => c.version },
              {
                key: 'status',
                header: 'Status',
                render: (c) => (
                  <Tag tone={/** @type {any} */ (COURSE_TONE[c.status])}>
                    {c.status === 'draft' ? 'Draft' : c.status === 'published' ? 'Published' : 'Archived'}
                  </Tag>
                ),
              },
              {
                key: 'actions',
                header: 'Actions',
                render: (c) =>
                  c.status === 'published' ? (
                    <Button size="sm" variant="tertiary" onClick={() => setStatus(c, 'archived')}>
                      Archive <span className="sr-only">{c.title}</span>
                    </Button>
                  ) : (
                    <Button size="sm" variant="secondary" onClick={() => setStatus(c, 'published')}>
                      Publish <span className="sr-only">{c.title}</span>
                    </Button>
                  ),
              },
            ]}
          />
        )}
      </QueryState>
    </Panel>
  );
}

function AssignmentsTab() {
  const { school } = useSchool();
  const qc = useQueryClient();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const [cancelling, setCancelling] = useState(/** @type {any} */ (null));
  const [error, setError] = useState(/** @type {any} */ (null));
  const [busy, setBusy] = useState(false);
  const list = useQuery({
    queryKey: ['training', school.id, 'assignments'],
    queryFn: () => api(`/schools/${school.id}/training/assignments`),
  });
  const cancel = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/schools/${school.id}/training/assignments/${cancelling.id}`, { method: 'DELETE' });
      await qc.invalidateQueries({ queryKey: trainingKeys.all(school.id) });
      setCancelling(null);
      toast('Assignment cancelled');
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div>
        <Button icon={Plus} onClick={() => setAdding(true)}>
          Assign a course
        </Button>
      </div>
      <Panel padded={false}>
        <QueryState
          query={list}
          loading={<TableSkeleton label="Loading assignments" />}
          empty={(d) => d.length === 0}
          emptyState={<EmptyState icon={BookOpenCheck} title="Nothing assigned" />}
        >
          {(d) => (
            <DataTable
              caption="Assignments"
              rows={d}
              columns={[
                { key: 'course', header: 'Course', render: (a) => a.courseTitle },
                {
                  key: 'to',
                  header: 'Assigned to',
                  render: (a) =>
                    a.target.type === 'role'
                      ? `All ${ROLE_LABEL[a.target.role]?.toLowerCase()}`
                      : a.target.name,
                },
                { key: 'due', header: 'Due', render: (a) => dayLabel(a.dueDate) },
                {
                  key: 'actions',
                  header: 'Actions',
                  render: (a) => (
                    <Button size="sm" variant="tertiary" onClick={() => setCancelling(a)}>
                      Cancel <span className="sr-only">assignment of {a.courseTitle}</span>
                    </Button>
                  ),
                },
              ]}
            />
          )}
        </QueryState>
      </Panel>
      {adding ? <AssignDrawer onClose={() => setAdding(false)} /> : null}
      <ConfirmDialog
        open={Boolean(cancelling)}
        onOpenChange={(o) => !o && setCancelling(null)}
        title="Cancel this assignment?"
        confirmLabel="Cancel assignment"
        loading={busy}
        error={error}
        onConfirm={cancel}
      >
        Completion records already earned are kept.
      </ConfirmDialog>
    </>
  );
}

function AssignDrawer({ onClose }) {
  const { school } = useSchool();
  const qc = useQueryClient();
  const toast = useToast();
  const courses = useQuery({
    queryKey: ['training', school.id, 'courses', 'published'],
    queryFn: () =>
      api(`/schools/${school.id}/training/courses`, { query: { status: 'published', limit: 100 } }),
  });
  const staff = useQuery({
    queryKey: ['members', school.id, 'staff-for-training'],
    queryFn: () => api(`/schools/${school.id}/members`, { query: { limit: 100 } }),
  });
  const [courseId, setCourseId] = useState('');
  const [type, setType] = useState('role');
  const [role, setRole] = useState('teacher');
  const [membershipId, setMembershipId] = useState('');
  const [dueDate, setDueDate] = useState(isoDay(30, school.timezone));
  const [errors, setErrors] = useState(/** @type {Record<string,string>} */ ({}));
  const [error, setError] = useState(/** @type {any} */ (null));
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const v = validate(assignmentInputSchema, {
      courseId,
      target: type === 'role' ? { type, role } : { type, membershipId },
      dueDate,
    });
    setErrors(v.errors ?? {});
    if (!v.ok) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/schools/${school.id}/training/assignments`, { method: 'POST', body: v.data });
      await qc.invalidateQueries({ queryKey: trainingKeys.all(school.id) });
      toast('Course assigned');
      onClose();
    } catch (e) {
      setErrors(serverFieldErrors(e));
      setError(e);
      setBusy(false);
    }
  };
  const members = (staff.data ?? []).filter(
    (m) => !m.roles.every((r) => r === 'guardian') && m.status === 'active',
  );
  return (
    <Drawer
      open
      onOpenChange={(o) => !o && onClose()}
      title="Assign a course"
      footer={
        <div className="flex gap-2">
          <Button loading={busy} onClick={submit}>
            Assign
          </Button>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        {error ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
        <FormField
          label="Course"
          required
          error={errors.courseId}
          hint="Only published courses can be assigned."
        >
          <Select value={courseId} onChange={(e) => setCourseId(e.target.value)}>
            <option value="">Choose a course</option>
            {(courses.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Assign to" required>
          <Select value={type} onChange={(e) => setType(e.target.value)}>
            <option value="role">Everyone with a role</option>
            <option value="member">One person</option>
          </Select>
        </FormField>
        {type === 'role' ? (
          <FormField label="Role" required error={errors['target.role']}>
            <Select value={role} onChange={(e) => setRole(e.target.value)}>
              {TRAINING_ASSIGNABLE_ROLES.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABEL[r]}
                </option>
              ))}
            </Select>
          </FormField>
        ) : (
          <FormField label="Person" required error={errors['target.membershipId']}>
            <Select value={membershipId} onChange={(e) => setMembershipId(e.target.value)}>
              <option value="">Choose a staff member</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {`${m.firstName} ${m.lastName}`.trim() || m.email}
                </option>
              ))}
            </Select>
          </FormField>
        )}
        <FormField label="Due date" required error={errors.dueDate}>
          <TextInput type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </FormField>
      </div>
    </Drawer>
  );
}

function ComplianceTab() {
  const { school, base } = useSchool();
  const qc = useQueryClient();
  const toast = useToast();
  const [courseId, setCourseId] = useState('');
  const [voiding, setVoiding] = useState(/** @type {any} */ (null));
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState(/** @type {Record<string,string>} */ ({}));
  const [error, setError] = useState(/** @type {any} */ (null));
  const [busy, setBusy] = useState(false);
  const courses = useQuery({
    queryKey: ['training', school.id, 'courses'],
    queryFn: () => api(`/schools/${school.id}/training/courses`, { query: { limit: 100 } }),
  });
  const report = useQuery({
    queryKey: ['training', school.id, 'compliance', courseId],
    queryFn: () =>
      api(`/schools/${school.id}/training/compliance`, { query: { courseId: courseId || undefined } }),
  });
  const doVoid = async () => {
    const v = validate(completionVoidSchema, { reason });
    setErrors(v.errors ?? {});
    if (!v.ok) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/schools/${school.id}/training/completions/${voiding.completionId}/void`, {
        method: 'POST',
        body: v.data,
      });
      await qc.invalidateQueries({ queryKey: trainingKeys.all(school.id) });
      setVoiding(null);
      setReason('');
      toast(`Record ${voiding.recordNumber} voided`);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div className="flex flex-wrap items-end gap-3">
        <FormField label="Course">
          <Select value={courseId} onChange={(e) => setCourseId(e.target.value)}>
            <option value="">All assigned courses</option>
            {(courses.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </Select>
        </FormField>
      </div>
      <QueryState query={report} loading={<TableSkeleton label="Loading compliance" />}>
        {(d) => (
          <>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
              {Object.entries(TRAINING_STATUS).map(([k, s]) => (
                <KPI key={k} label={s.label} value={d.summary[k] ?? 0} />
              ))}
            </div>
            <Panel padded={false}>
              {d.rows.length === 0 ? (
                <EmptyState
                  icon={BookOpenCheck}
                  title="No assigned training"
                  description="Assign a course to see progress here."
                />
              ) : (
                <DataTable
                  caption="Training compliance"
                  rows={d.rows}
                  rowKey={(r) => `${r.userId}:${r.courseId}`}
                  columns={[
                    { key: 'name', header: 'Staff member', render: (r) => r.name },
                    { key: 'course', header: 'Course', render: (r) => r.courseTitle },
                    { key: 'due', header: 'Due', render: (r) => dayLabel(r.dueDate) },
                    { key: 'status', header: 'Status', render: (r) => <TrainingStatus status={r.status} /> },
                    {
                      key: 'record',
                      header: 'Record',
                      render: (r) =>
                        r.completionId ? (
                          <Link
                            className="font-mono underline"
                            to={`${base}/training/completions/${r.completionId}`}
                          >
                            {r.recordNumber}
                          </Link>
                        ) : (
                          '—'
                        ),
                    },
                    {
                      key: 'expires',
                      header: 'Valid until',
                      render: (r) => (r.completionId ? dayLabel(r.expiresOn) : '—'),
                    },
                    {
                      key: 'actions',
                      header: 'Actions',
                      render: (r) =>
                        r.completionId ? (
                          <Button size="sm" variant="tertiary" onClick={() => setVoiding(r)}>
                            Void <span className="sr-only">record {r.recordNumber}</span>
                          </Button>
                        ) : null,
                    },
                  ]}
                />
              )}
            </Panel>
          </>
        )}
      </QueryState>
      <ConfirmDialog
        open={Boolean(voiding)}
        onOpenChange={(o) => !o && setVoiding(null)}
        title={`Void record ${voiding?.recordNumber ?? ''}?`}
        confirmLabel="Void record"
        loading={busy}
        error={error}
        onConfirm={doVoid}
      >
        <p className="mb-3">
          The record stays on file, marked as voided with your reason. The person will need to complete the
          course again.
        </p>
        <FormField label="Reason" required error={errors.reason}>
          <TextArea value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
        </FormField>
      </ConfirmDialog>
    </>
  );
}
