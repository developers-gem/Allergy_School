import { useEffect, useState } from 'react';
import { Navigate, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, Pencil, Star, UserPlus, Users } from 'lucide-react';
import { GUARDIAN_RELATIONSHIPS } from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { formatDate, formatDateTime, gradeLabel, humanize, personName } from '../../lib/format.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Avatar,
  Breadcrumbs,
  Button,
  Checkbox,
  ConfirmDialog,
  DescriptionList,
  Drawer,
  EmptyState,
  ErrorState,
  FormField,
  InlineAlert,
  Panel,
  QueryState,
  RouteTabs,
  SearchInput,
  Select,
  Skeleton,
  StatusChip,
  Tag,
  useToast,
} from '../../components/ui/index.js';
import { useStructure } from '../people/hooks.js';
import { StudentFormDrawer } from './StudentForm.jsx';
import { AllergiesTab } from '../clinical/AllergiesTab.jsx';
import { PlanTab } from '../clinical/PlanTab.jsx';
import { HistoryTab } from '../clinical/HistoryTab.jsx';
import { TranslationsTab } from '../translations/TranslationsTab.jsx';
import { StartEmergencyButton } from '../incidents/StartEmergency.jsx';

/**
 * Student workspace (spec §8.4): sticky identity header plus route tabs. Tabs are shown only to people
 * whose permissions allow the matching API calls; the server enforces the same rules.
 */
export function StudentWorkspace() {
  const { studentId = '' } = useParams();
  const { school, can, base } = useSchool();
  const student = useQuery({
    queryKey: ['student', school.id, studentId],
    queryFn: () => api(`/schools/${school.id}/students/${studentId}`),
  });
  const crumbs = [{ label: 'Students', to: `${base}/students` }];

  if (student.isPending) {
    return (
      <div className="flex flex-col gap-4" aria-busy="true">
        <Skeleton className="h-24" />
        <Skeleton className="h-64" />
      </div>
    );
  }
  if (student.isError) {
    return (
      <>
        <Breadcrumbs items={[...crumbs, { label: 'Student' }]} />
        <ErrorState
          title={
            /** @type {any} */ (student.error).status === 404
              ? 'Student not found'
              : 'This student could not be loaded'
          }
          error={
            /** @type {any} */ (student.error).status === 404
              ? {
                  message:
                    'The student does not exist, was archived, or is outside the classes and groups assigned to you.',
                }
              : student.error
          }
          onRetry={/** @type {any} */ (student.error).status === 404 ? undefined : () => student.refetch()}
        />
      </>
    );
  }
  const s = student.data;
  const wbase = `${base}/students/${s.id}`;
  const clinical = can('allergy.write') || can('plan.draft');
  const showPlan = clinical || can('plan.read');
  return (
    <>
      <div className="sticky top-0 z-10 -mx-4 flex flex-col gap-3 border-b border-border bg-canvas/95 px-4 pt-1 backdrop-blur md:-mx-8 md:px-8">
        <Breadcrumbs items={[...crumbs, { label: personName(s) }]} />
        <div className="flex flex-wrap items-center gap-4">
          <Avatar person={s} size="lg" />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <h1 className="text-h1 font-semibold">
              {personName(s)}
              {s.preferredName ? (
                <span className="ml-2 text-h3 font-normal text-text-muted">“{s.preferredName}”</span>
              ) : null}
            </h1>
            <div className="flex flex-wrap items-center gap-2 text-body-sm text-text-muted">
              <span className="font-mono">{s.studentNumber}</span>
              <span aria-hidden="true">·</span>
              <span>{gradeLabel(s.grade)}</span>
              <span aria-hidden="true">·</span>
              <span>{s.classroomName ?? 'No classroom'}</span>
              <StatusChip status={s.enrollmentStatus} />
            </div>
          </div>
          {can('incident.report') && s.enrollmentStatus === 'enrolled' ? (
            <StartEmergencyButton studentId={s.id} />
          ) : null}
        </div>
        <RouteTabs
          label="Student sections"
          tabs={[
            { to: wbase, label: 'Profile', end: true },
            { to: `${wbase}/allergies`, label: 'Allergies' },
            showPlan && { to: `${wbase}/plan`, label: 'Emergency plan' },
            { to: `${wbase}/family`, label: 'Family' },
            can('translation.generate') && { to: `${wbase}/translations`, label: 'Translations' },
            clinical && { to: `${wbase}/history`, label: 'History' },
          ].filter(Boolean)}
        />
      </div>
      <Routes>
        <Route index element={<ProfileTab student={s} />} />
        <Route path="allergies" element={<AllergiesTab student={s} />} />
        {showPlan ? <Route path="plan" element={<PlanTab student={s} />} /> : null}
        {clinical ? <Route path="history" element={<HistoryTab student={s} />} /> : null}
        {can('translation.generate') ? (
          <Route path="translations" element={<TranslationsTab student={s} />} />
        ) : null}
        <Route path="family" element={<FamilyTab student={s} canEdit={can('student.write')} />} />
        <Route path="*" element={<Navigate to={wbase} replace />} />
      </Routes>
    </>
  );
}

function ProfileTab({ student: s }) {
  const { school, can, base } = useSchool();
  const groups = useStructure(school.id, 'groups', s.groupIds.length > 0 && can('school.read'));
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [archiveError, setArchiveError] = useState(null);
  const [busy, setBusy] = useState(false);
  const canEdit = can('student.write');
  const groupNames = s.groupIds
    .map((id) => (groups.data ?? []).find((g) => g.id === id)?.name)
    .filter(Boolean);

  const archive = async () => {
    setBusy(true);
    setArchiveError(null);
    try {
      await api(`/schools/${school.id}/students/${s.id}`, { method: 'DELETE' });
      await qc.invalidateQueries({ queryKey: ['students', school.id] });
      await qc.invalidateQueries({ queryKey: ['count', 'students', school.id] });
      qc.removeQueries({ queryKey: ['student', school.id, s.id] });
      toast('Student archived');
      navigate(`${base}/students`);
    } catch (e) {
      setArchiveError(e);
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-6 xl:grid-cols-[2fr_1fr]">
      <Panel
        title="Profile"
        actions={
          canEdit ? (
            <Button variant="secondary" size="sm" icon={Pencil} onClick={() => setEditing(true)}>
              Edit
            </Button>
          ) : null
        }
      >
        <DescriptionList
          items={[
            { label: 'Legal name', value: `${s.firstName} ${s.lastName}` },
            { label: 'Preferred name', value: s.preferredName || null },
            { label: 'Student number', value: s.studentNumber, mono: true },
            {
              label: 'Date of birth',
              value: s.dateOfBirth ? formatDate(`${s.dateOfBirth}T12:00:00Z`, 'UTC') : null,
            },
            { label: 'Grade', value: gradeLabel(s.grade) },
            { label: 'Classroom', value: s.classroomName },
            {
              label: 'Groups',
              value: groupNames.length
                ? groupNames.join(', ')
                : s.groupIds.length
                  ? `${s.groupIds.length} group(s)`
                  : null,
            },
            { label: 'Enrollment', value: humanize(s.enrollmentStatus) },
            { label: 'Last updated', value: formatDateTime(s.updatedAt, school.timezone) },
          ]}
        />
        {'notes' in s ? (
          <div className="mt-6 flex flex-col gap-1">
            <h3 className="text-label font-medium text-text-muted">Internal notes</h3>
            <p className="text-body whitespace-pre-wrap">{s.notes || '—'}</p>
          </div>
        ) : null}
      </Panel>
      <div className="flex flex-col gap-6">
        <Panel title="Emergency contacts">
          {s.emergencyContacts.length ? (
            <ol className="flex flex-col gap-3">
              {s.emergencyContacts.map((c, i) => (
                <li key={i} className="flex flex-col">
                  <span className="font-medium">
                    {i + 1}. {c.name}
                  </span>
                  <span className="text-body-sm text-text-muted">
                    {c.relationship || 'Relationship not set'}
                  </span>
                  <a className="font-mono text-body-sm text-navy-800 underline" href={`tel:${c.phone}`}>
                    {c.phone}
                  </a>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-body-sm text-text-muted">
              No emergency contacts recorded.{canEdit ? ' Use Edit to add them.' : ''}
            </p>
          )}
        </Panel>
        {canEdit ? (
          <Panel title="Archive">
            <p className="mb-3 text-body-sm text-text-muted">
              Archiving hides the student from lists. The record and its history are kept.
            </p>
            <Button variant="danger" size="sm" icon={Archive} onClick={() => setArchiving(true)}>
              Archive student
            </Button>
          </Panel>
        ) : null}
      </div>
      {editing ? (
        <StudentFormDrawer
          student={s}
          onClose={() => setEditing(false)}
          onSaved={async () => {
            await qc.invalidateQueries({ queryKey: ['student', school.id, s.id] });
            await qc.invalidateQueries({ queryKey: ['students', school.id] });
            setEditing(false);
            toast('Changes saved');
          }}
        />
      ) : null}
      <ConfirmDialog
        open={archiving}
        onOpenChange={setArchiving}
        title={`Archive ${personName(s)}?`}
        confirmLabel="Archive"
        tone="danger"
        loading={busy}
        error={archiveError}
        onConfirm={archive}
      >
        The student disappears from lists and searches. Guardian links are kept.
      </ConfirmDialog>
    </div>
  );
}

function FamilyTab({ student: s, canEdit }) {
  const { school, can } = useSchool();
  const qc = useQueryClient();
  const toast = useToast();
  const key = ['guardians', school.id, s.id];
  const guardians = useQuery({
    queryKey: key,
    queryFn: () => api(`/schools/${school.id}/students/${s.id}/guardians`),
  });
  const [linking, setLinking] = useState(false);
  const [unlinking, setUnlinking] = useState(/** @type {any} */ (null));
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: key });

  const patch = async (link, body, msg) => {
    try {
      await api(`/schools/${school.id}/students/${s.id}/guardians/${link.id}`, { method: 'PATCH', body });
      await refresh();
      toast(msg);
    } catch (e) {
      toast(e.message, 'danger');
    }
  };
  const unlink = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/schools/${school.id}/students/${s.id}/guardians/${unlinking.id}`, { method: 'DELETE' });
      await refresh();
      setUnlinking(null);
      toast('Guardian unlinked');
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel
      title="Parents and guardians"
      actions={
        canEdit && can('member.read') ? (
          <Button size="sm" icon={UserPlus} onClick={() => setLinking(true)}>
            Link a guardian
          </Button>
        ) : null
      }
      padded={false}
    >
      <QueryState
        query={guardians}
        empty={(d) => d.length === 0}
        emptyState={
          <EmptyState
            icon={Users}
            title="No guardians linked"
            description={
              canEdit
                ? 'Link a family member who already has an account, or invite one from Invitations with this student selected.'
                : undefined
            }
          />
        }
      >
        {(links) => (
          <ul className="divide-y divide-border">
            {links.map((g) => (
              <li key={g.id} className="flex flex-wrap items-center gap-4 px-5 py-4">
                <Avatar person={g} />
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="flex items-center gap-2 font-medium">
                    {personName(g) || g.email}
                    {g.isPrimary ? (
                      <Tag tone="navy">
                        <Star aria-hidden="true" className="size-3" /> Primary
                      </Tag>
                    ) : null}
                  </span>
                  <span className="text-body-sm text-text-muted">
                    {humanize(g.relationship)} · {g.email}
                  </span>
                  <span className="text-body-sm text-text-muted">
                    {g.receivesNotifications ? 'Receives notifications' : 'No notifications'} ·{' '}
                    {g.canSubmitUpdates ? 'Can submit updates' : 'View only'}
                  </span>
                </div>
                {canEdit ? (
                  <div className="flex flex-wrap gap-2">
                    {!g.isPrimary ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => patch(g, { isPrimary: true }, 'Primary guardian updated')}
                      >
                        Make primary
                      </Button>
                    ) : null}
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        patch(
                          g,
                          { receivesNotifications: !g.receivesNotifications },
                          'Notification setting saved',
                        )
                      }
                    >
                      {g.receivesNotifications ? 'Stop notifications' : 'Send notifications'}
                    </Button>
                    <Button variant="tertiary" size="sm" onClick={() => setUnlinking(g)}>
                      Unlink
                    </Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </QueryState>
      {linking ? (
        <LinkGuardianDrawer
          student={s}
          onClose={() => setLinking(false)}
          onLinked={async () => {
            await refresh();
            setLinking(false);
            toast('Guardian linked');
          }}
        />
      ) : null}
      <ConfirmDialog
        open={Boolean(unlinking)}
        onOpenChange={(o) => !o && setUnlinking(null)}
        title="Unlink this guardian?"
        confirmLabel="Unlink"
        tone="danger"
        loading={busy}
        error={error}
        onConfirm={unlink}
      >
        {unlinking
          ? `${personName(unlinking) || unlinking.email} will no longer see ${personName(s)} in their account.`
          : null}
      </ConfirmDialog>
    </Panel>
  );
}

function LinkGuardianDrawer({ student, onClose, onLinked }) {
  const { school } = useSchool();
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [chosen, setChosen] = useState(/** @type {any} */ (null));
  const [relationship, setRelationship] = useState('parent');
  const [isPrimary, setIsPrimary] = useState(false);
  const [error, setError] = useState(/** @type {any} */ (null));
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 200);
    return () => clearTimeout(t);
  }, [text]);
  const families = useQuery({
    queryKey: ['members', school.id, 'family-picker', q],
    queryFn: () =>
      api(`/schools/${school.id}/members`, {
        query: { kind: 'family', status: 'active', q: q || undefined, limit: 8 },
      }),
  });

  const submit = async (e) => {
    e.preventDefault();
    if (!chosen) {
      setError({ message: 'Choose a family member.' });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api(`/schools/${school.id}/students/${student.id}/guardians`, {
        method: 'POST',
        body: { membershipId: chosen.id, relationship, isPrimary },
      });
      await onLinked();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  return (
    <Drawer
      open
      onOpenChange={(o) => !o && onClose()}
      title="Link a guardian"
      description={`Family members with an account in ${school.name}. To add someone new, send a family invitation.`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="link-guardian" loading={busy}>
            Link guardian
          </Button>
        </>
      }
    >
      <form id="link-guardian" onSubmit={submit} className="flex flex-col gap-5">
        {error ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
        <SearchInput
          label="Search family members by name or email"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        {families.isPending ? (
          <Skeleton className="h-24" />
        ) : families.isError ? (
          <ErrorState error={families.error} onRetry={() => families.refetch()} />
        ) : families.data.length === 0 ? (
          <p className="text-body-sm text-text-muted">No active family members match.</p>
        ) : (
          <fieldset className="flex flex-col gap-1">
            <legend className="sr-only">Family member</legend>
            {families.data.map((m) => (
              <label
                key={m.id}
                className="flex cursor-pointer items-center gap-3 rounded-md border border-border p-2 has-[:checked]:border-navy-600 has-[:checked]:bg-navy-100"
              >
                <input
                  type="radio"
                  name="guardian"
                  className="accent-navy-800"
                  checked={chosen?.id === m.id}
                  onChange={() => setChosen(m)}
                />
                <span className="flex flex-col">
                  <span className="font-medium">{personName(m) || m.email}</span>
                  <span className="text-body-sm text-text-muted">{m.email}</span>
                </span>
              </label>
            ))}
          </fieldset>
        )}
        <FormField label="Relationship">
          <Select value={relationship} onChange={(e) => setRelationship(e.target.value)}>
            {GUARDIAN_RELATIONSHIPS.map((r) => (
              <option key={r} value={r}>
                {humanize(r)}
              </option>
            ))}
          </Select>
        </FormField>
        <Checkbox
          label="Primary guardian"
          description="The first person the school contacts."
          checked={isPrimary}
          onCheckedChange={(v) => setIsPrimary(Boolean(v))}
        />
      </form>
    </Drawer>
  );
}
