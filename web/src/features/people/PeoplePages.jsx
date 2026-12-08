import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { UserPlus, Users, UsersRound } from 'lucide-react';
import { GUARDIAN_RELATIONSHIPS } from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { useAuth } from '../../lib/auth.jsx';
import { formatDate, humanize, personName } from '../../lib/format.js';
import { usePaged } from '../../lib/queries.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Avatar,
  Button,
  ButtonLink,
  Checkbox,
  ConfirmDialog,
  DataTable,
  DescriptionList,
  Drawer,
  EmptyState,
  FormField,
  InlineAlert,
  PageHeader,
  Pagination,
  Panel,
  QueryState,
  SearchInput,
  Select,
  StatusChip,
  Tag,
  TextInput,
  useToast,
} from '../../components/ui/index.js';
import { PermissionPicker } from '../school/PermissionPicker.jsx';
import { StudentPicker } from '../students/StudentPicker.jsx';
import { useRoles, useStructure } from './hooks.js';

export const StaffPage = () => <MembersPage kind="staff" />;
export const FamiliesPage = () => <MembersPage kind="family" />;

function useDebounced(value, ms = 250) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** @param {{ kind: 'staff' | 'family' }} props */
function MembersPage({ kind }) {
  const { school, can, base } = useSchool();
  const [params, setParams] = useSearchParams();
  const [text, setText] = useState(params.get('q') ?? '');
  const q = useDebounced(text);
  const page = Number(params.get('page') ?? 1);
  const status = params.get('status') ?? '';
  const roles = useRoles(school.id);
  const query = usePaged(['members', school.id, kind], `/schools/${school.id}/members`, {
    kind,
    q: q || undefined,
    status: status || undefined,
    page,
    limit: 25,
  });
  const [selected, setSelected] = useState(/** @type {any} */ (null));
  const roleName = (key) => roles.data?.roles.find((r) => r.key === key)?.name ?? humanize(key);

  const setParam = (k, v) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    if (k !== 'page') next.delete('page');
    setParams(next, { replace: true });
  };
  useEffect(() => {
    if ((params.get('q') ?? '') !== q) setParam('q', q);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const title = kind === 'staff' ? 'Staff' : 'Families';
  const columns = [
    {
      key: 'name',
      header: 'Name',
      render: (m) => (
        <span className="flex items-center gap-2">
          <Avatar person={m} size="sm" />
          {personName(m)}
        </span>
      ),
    },
    { key: 'email', header: 'Email' },
    ...(kind === 'staff'
      ? [
          {
            key: 'roles',
            header: 'Roles',
            render: (m) => (
              <span className="flex flex-wrap gap-1">
                {m.roles.map((r) => (
                  <Tag key={r} tone="navy">
                    {roleName(r)}
                  </Tag>
                ))}
              </span>
            ),
          },
          { key: 'title', header: 'Job title', render: (m) => m.title || '—' },
        ]
      : []),
    { key: 'status', header: 'Status', render: (m) => <StatusChip status={m.status} /> },
    { key: 'createdAt', header: 'Member since', render: (m) => formatDate(m.createdAt, school.timezone) },
  ];

  return (
    <>
      <PageHeader
        title={title}
        description={
          kind === 'staff'
            ? 'People who work at the school, their roles and the classes they support.'
            : 'Parents and guardians, and the children they are linked to.'
        }
        actions={
          can('member.manage') ? (
            <ButtonLink icon={UserPlus} to={`${base}/invitations?new=1&type=${kind}`}>
              {kind === 'staff' ? 'Invite staff' : 'Invite a family member'}
            </ButtonLink>
          ) : null
        }
      />
      <Panel padded={false}>
        <div className="flex flex-wrap gap-3 border-b border-border p-4">
          <SearchInput
            label={`Search ${title.toLowerCase()} by name or email`}
            className="min-w-64 flex-1"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <Select
            aria-label="Status"
            className="w-48"
            value={status}
            onChange={(e) => setParam('status', e.target.value)}
          >
            <option value="">All statuses</option>
            <option value="active">Active</option>
            <option value="deactivated">Deactivated</option>
          </Select>
        </div>
        <QueryState
          query={query}
          empty={(d) => d.data.length === 0}
          emptyState={
            <EmptyState
              icon={kind === 'staff' ? Users : UsersRound}
              title={
                q || status
                  ? 'No one matches these filters'
                  : kind === 'staff'
                    ? 'No staff yet'
                    : 'No family members yet'
              }
              description={
                can('member.manage') && !q && !status
                  ? 'Invite people by email. They choose their own password when they accept.'
                  : undefined
              }
            />
          }
        >
          {(d) => (
            <>
              <DataTable
                caption={title}
                columns={columns}
                rows={d.data}
                onRowClick={setSelected}
                rowLabel={(m) => `Open ${personName(m)}`}
              />
              <Pagination
                meta={d.meta}
                onPage={(p) => setParam('page', String(p))}
                noun={kind === 'staff' ? 'staff' : 'family members'}
              />
            </>
          )}
        </QueryState>
      </Panel>
      {selected ? <MemberDrawer member={selected} kind={kind} onClose={() => setSelected(null)} /> : null}
    </>
  );
}

/** @param {{ member: any, kind: 'staff'|'family', onClose: () => void }} props */
function MemberDrawer({ member, kind, onClose }) {
  const { school, can } = useSchool();
  const { user } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const detail = useQuery({
    queryKey: ['member', school.id, member.id],
    queryFn: () => api(`/schools/${school.id}/members/${member.id}`),
    initialData: member,
  });
  const m = detail.data;
  const roles = useRoles(school.id);
  const manage = can('member.manage');
  const isSelf = m.userId === user?.id;
  const [form, setForm] = useState(() => toForm(m));
  const [errors, setErrors] = useState(/** @type {Record<string, string>} */ ({}));
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [statusError, setStatusError] = useState(null);
  useEffect(() => setForm(toForm(m)), [m]);
  const classrooms = useStructure(school.id, 'classrooms', kind === 'staff');
  const groups = useStructure(school.id, 'groups', kind === 'staff');
  const departments = useStructure(school.id, 'departments', kind === 'staff');

  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['members', school.id] }),
      qc.invalidateQueries({ queryKey: ['member', school.id, member.id] }),
    ]);

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    try {
      const body = {
        roles: form.roles,
        title: form.title,
        departmentId: form.departmentId || null,
        assignedClassroomIds: form.assignedClassroomIds,
        assignedGroupIds: form.assignedGroupIds,
        ...(can('role.manage') ? { permissionOverrides: { grant: form.grant, deny: form.deny } } : {}),
      };
      await api(`/schools/${school.id}/members/${m.id}`, { method: 'PATCH', body });
      await refresh();
      if (isSelf) await qc.invalidateQueries({ queryKey: ['school', school.id] });
      toast('Member updated');
    } catch (err) {
      setErrors({ ...(err.fieldErrors ?? {}), _form: err.message });
    } finally {
      setBusy(false);
    }
  };

  const toggleStatus = async () => {
    setBusy(true);
    setStatusError(null);
    try {
      await api(
        `/schools/${school.id}/members/${m.id}/${m.status === 'active' ? 'deactivate' : 'reactivate'}`,
        { method: 'POST' },
      );
      await refresh();
      toast(m.status === 'active' ? 'Membership deactivated' : 'Membership reactivated');
      setConfirm(false);
    } catch (err) {
      setStatusError(err);
    } finally {
      setBusy(false);
    }
  };

  const staffRoles = (roles.data?.roles ?? []).filter((r) => r.key !== 'guardian');
  const toggleIn = (key, id, on) =>
    setForm((f) => ({ ...f, [key]: on ? [...f[key], id] : f[key].filter((x) => x !== id) }));

  return (
    <Drawer
      open
      onOpenChange={(o) => !o && onClose()}
      width="lg"
      title={personName(m)}
      description={m.email ?? undefined}
      footer={
        manage ? (
          <>
            {!isSelf ? (
              <Button
                variant={m.status === 'active' ? 'danger' : 'secondary'}
                className="mr-auto"
                onClick={() => setConfirm(true)}
              >
                {m.status === 'active' ? 'Deactivate' : 'Reactivate'}
              </Button>
            ) : null}
            <Button variant="secondary" onClick={onClose}>
              Close
            </Button>
            {kind === 'staff' ? (
              <Button type="submit" form="member-form" loading={busy}>
                Save changes
              </Button>
            ) : null}
          </>
        ) : (
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        )
      }
    >
      <div className="flex flex-col gap-6">
        <DescriptionList
          items={[
            { label: 'Status', value: <StatusChip status={m.status} /> },
            { label: 'Member since', value: formatDate(m.createdAt, school.timezone) },
          ]}
        />
        {isSelf ? (
          <InlineAlert tone="info">
            This is your own membership. You cannot remove your own administrator role or deactivate yourself.
          </InlineAlert>
        ) : null}
        {kind === 'staff' ? (
          <form id="member-form" onSubmit={save} className="flex flex-col gap-6" noValidate>
            {errors._form ? <InlineAlert tone="danger">{errors._form}</InlineAlert> : null}
            <fieldset className="flex flex-col gap-2" disabled={!manage}>
              <legend className="mb-1 text-h3 font-semibold">Roles</legend>
              {errors.roles ? <p className="text-body-sm font-medium text-red-700">{errors.roles}</p> : null}
              {staffRoles.map((r) => (
                <Checkbox
                  key={r.key}
                  label={r.name}
                  description={r.description}
                  checked={form.roles.includes(r.key)}
                  disabled={!manage}
                  onCheckedChange={(v) => toggleIn('roles', r.key, v)}
                />
              ))}
            </fieldset>
            <div className="grid gap-4 md:grid-cols-2">
              <FormField label="Job title" error={errors.title}>
                <TextInput
                  value={form.title}
                  disabled={!manage}
                  onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                />
              </FormField>
              <FormField label="Department" error={errors.departmentId}>
                <Select
                  value={form.departmentId}
                  disabled={!manage}
                  onChange={(e) => setForm((f) => ({ ...f, departmentId: e.target.value }))}
                >
                  <option value="">None</option>
                  {(departments.data ?? []).map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </Select>
              </FormField>
            </div>
            <fieldset className="flex flex-col gap-2" disabled={!manage}>
              <legend className="mb-1 text-h3 font-semibold">Assigned classrooms and groups</legend>
              <p className="text-body-sm text-text-muted">
                Teachers and staff see only students in the classrooms and groups assigned here.
              </p>
              {(classrooms.data ?? []).length + (groups.data ?? []).length === 0 ? (
                <p className="text-body-sm text-text-muted">No classrooms or groups exist yet.</p>
              ) : null}
              {(classrooms.data ?? []).map((c) => (
                <Checkbox
                  key={c.id}
                  label={c.name}
                  description="Classroom"
                  checked={form.assignedClassroomIds.includes(c.id)}
                  disabled={!manage}
                  onCheckedChange={(v) => toggleIn('assignedClassroomIds', c.id, v)}
                />
              ))}
              {(groups.data ?? []).map((g) => (
                <Checkbox
                  key={g.id}
                  label={g.name}
                  description={`Group · ${humanize(g.kind)}`}
                  checked={form.assignedGroupIds.includes(g.id)}
                  disabled={!manage}
                  onCheckedChange={(v) => toggleIn('assignedGroupIds', g.id, v)}
                />
              ))}
            </fieldset>
            {can('role.manage') && roles.data ? (
              <details className="rounded-lg border border-border p-4">
                <summary className="cursor-pointer font-semibold">
                  Permission overrides ({form.grant.length} granted, {form.deny.length} denied)
                </summary>
                <div className="mt-4 grid gap-6 lg:grid-cols-2">
                  <div>
                    <p className="mb-2 font-medium">Grant in addition to roles</p>
                    <PermissionPicker
                      catalog={roles.data.permissions}
                      selected={form.grant}
                      disabledKeys={form.deny}
                      onChange={(grant) => setForm((f) => ({ ...f, grant }))}
                    />
                  </div>
                  <div>
                    <p className="mb-2 font-medium">Deny even if a role grants it</p>
                    <PermissionPicker
                      catalog={roles.data.permissions}
                      selected={form.deny}
                      disabledKeys={form.grant}
                      onChange={(deny) => setForm((f) => ({ ...f, deny }))}
                    />
                  </div>
                </div>
              </details>
            ) : null}
          </form>
        ) : (
          <FamilyLinks member={m} />
        )}
      </div>
      <ConfirmDialog
        open={confirm}
        onOpenChange={(o) => {
          setConfirm(o);
          if (!o) setStatusError(null);
        }}
        title={m.status === 'active' ? `Deactivate ${personName(m)}?` : `Reactivate ${personName(m)}?`}
        tone={m.status === 'active' ? 'danger' : 'primary'}
        confirmLabel={m.status === 'active' ? 'Deactivate' : 'Reactivate'}
        loading={busy}
        error={statusError}
        onConfirm={toggleStatus}
      >
        {m.status === 'active'
          ? 'They lose access to this school immediately. Their history is kept and you can reactivate them later.'
          : 'They regain access with their previous roles.'}
      </ConfirmDialog>
    </Drawer>
  );
}

const toForm = (m) => ({
  roles: m.roles ?? [],
  title: m.title ?? '',
  departmentId: m.departmentId ?? '',
  assignedClassroomIds: m.assignedClassroomIds ?? [],
  assignedGroupIds: m.assignedGroupIds ?? [],
  grant: m.permissionOverrides?.grant ?? [],
  deny: m.permissionOverrides?.deny ?? [],
});

/** Children linked to a family member, with link/unlink for record maintainers. */
function FamilyLinks({ member }) {
  const { school, can, base } = useSchool();
  const qc = useQueryClient();
  const toast = useToast();
  const canStudents = can('student.read');
  const key = ['member-students', school.id, member.id];
  const links = useQuery({
    queryKey: key,
    queryFn: () => api(`/schools/${school.id}/members/${member.id}/students`),
    enabled: canStudents,
  });
  const [picked, setPicked] = useState([]);
  const [relationship, setRelationship] = useState('parent');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!canStudents)
    return <p className="text-body-sm text-text-muted">You do not have access to student records.</p>;

  const link = async () => {
    setBusy(true);
    setError('');
    try {
      for (const s of picked) {
        await api(`/schools/${school.id}/students/${s.id}/guardians`, {
          method: 'POST',
          body: { membershipId: member.id, relationship },
        });
      }
      setPicked([]);
      await qc.invalidateQueries({ queryKey: key });
      toast('Linked');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const unlink = async (row) => {
    await api(`/schools/${school.id}/students/${row.student.id}/guardians/${row.linkId}`, {
      method: 'DELETE',
    });
    await qc.invalidateQueries({ queryKey: key });
    toast('Unlinked');
  };

  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-h3 font-semibold">Linked children</h3>
      <QueryState
        query={links}
        empty={(d) => d.length === 0}
        emptyState={<p className="text-body-sm text-text-muted">No children linked yet.</p>}
      >
        {(rows) => (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {rows.map((r) => (
              <li key={r.linkId} className="flex items-center justify-between gap-3 px-4 py-3">
                <div>
                  <Link
                    to={`${base}/students/${r.student.id}`}
                    className="font-medium text-navy-800 hover:underline"
                  >
                    {personName(r.student)}
                  </Link>
                  <p className="text-body-sm text-text-muted">
                    {humanize(r.relationship)}
                    {r.isPrimary ? ' · primary contact' : ''}
                  </p>
                </div>
                {can('student.write') ? (
                  <Button size="sm" variant="tertiary" onClick={() => unlink(r)}>
                    Unlink
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </QueryState>
      {can('student.write') && member.status === 'active' ? (
        <div className="flex flex-col gap-3 rounded-lg border border-border p-4">
          <p className="font-medium">Link another child</p>
          {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
          <StudentPicker schoolId={school.id} value={picked} onChange={setPicked} />
          <FormField label="Relationship">
            <Select value={relationship} onChange={(e) => setRelationship(e.target.value)}>
              {GUARDIAN_RELATIONSHIPS.map((r) => (
                <option key={r} value={r}>
                  {humanize(r)}
                </option>
              ))}
            </Select>
          </FormField>
          <Button className="self-start" disabled={!picked.length} loading={busy} onClick={link}>
            Link {picked.length > 1 ? `${picked.length} children` : 'child'}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
