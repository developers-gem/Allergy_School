import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Mail, UserPlus } from 'lucide-react';
import { GUARDIAN_RELATIONSHIPS, emailSchema } from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { formatDateTime, humanize } from '../../lib/format.js';
import { usePaged } from '../../lib/queries.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Button,
  Checkbox,
  ConfirmDialog,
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
  StatusChip,
  Tag,
  TextInput,
  useToast,
} from '../../components/ui/index.js';
import { StudentPicker } from '../students/StudentPicker.jsx';
import { useRoles } from './hooks.js';

export function InvitationsPage() {
  const { school, can } = useSchool();
  const qc = useQueryClient();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? 'pending';
  const page = Number(params.get('page') ?? 1);
  const query = usePaged(['invitations', school.id], `/schools/${school.id}/invitations`, {
    status: status === 'all' ? undefined : status,
    page,
    limit: 25,
  });
  const roles = useRoles(school.id);
  const roleName = (key) => roles.data?.roles.find((r) => r.key === key)?.name ?? humanize(key);
  const [revoking, setRevoking] = useState(/** @type {any} */ (null));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const manage = can('member.manage');
  const drawerOpen = params.get('new') === '1';

  const setParam = (k, v) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    if (k !== 'page') next.delete('page');
    setParams(next, { replace: true });
  };
  const closeDrawer = () => {
    const next = new URLSearchParams(params);
    next.delete('new');
    next.delete('type');
    setParams(next, { replace: true });
  };
  const refresh = () => qc.invalidateQueries({ queryKey: ['invitations', school.id] });

  const resend = async (inv) => {
    try {
      await api(`/schools/${school.id}/invitations/${inv.id}/resend`, { method: 'POST' });
      await refresh();
      toast(`New invitation sent to ${inv.email}`);
    } catch (err) {
      toast(err.message, 'danger');
    }
  };
  const revoke = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/schools/${school.id}/invitations/${revoking.id}/revoke`, { method: 'POST' });
      await refresh();
      toast('Invitation revoked');
      setRevoking(null);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const columns = [
    { key: 'email', header: 'Email' },
    {
      key: 'roles',
      header: 'Role',
      render: (i) => (
        <span className="flex flex-wrap gap-1">
          {i.roles.map((r) => (
            <Tag key={r} tone="navy">
              {roleName(r)}
            </Tag>
          ))}
          {i.studentLinks?.length ? <Tag>{i.studentLinks.length} linked</Tag> : null}
        </span>
      ),
    },
    { key: 'status', header: 'Status', render: (i) => <StatusChip status={i.status} /> },
    { key: 'createdAt', header: 'Sent', render: (i) => formatDateTime(i.createdAt, school.timezone) },
    {
      key: 'expiresAt',
      header: 'Expires',
      render: (i) => (i.status === 'pending' ? formatDateTime(i.expiresAt, school.timezone) : '—'),
    },
    ...(manage
      ? [
          {
            key: 'actions',
            header: 'Actions',
            className: 'text-right',
            render: (i) =>
              i.status === 'pending' || i.status === 'expired' ? (
                <div className="flex justify-end gap-1">
                  <Button size="sm" variant="secondary" onClick={() => resend(i)}>
                    Resend
                  </Button>
                  {i.status === 'pending' ? (
                    <Button size="sm" variant="tertiary" onClick={() => setRevoking(i)}>
                      Revoke
                    </Button>
                  ) : null}
                </div>
              ) : null,
          },
        ]
      : []),
  ];

  return (
    <>
      <PageHeader
        title="Invitations"
        description="Invitation links work once and expire after 7 days. Resending replaces the previous link."
        actions={
          manage ? (
            <Button icon={UserPlus} onClick={() => setParam('new', '1')}>
              Invite people
            </Button>
          ) : null
        }
      />
      <Panel padded={false}>
        <div className="flex gap-3 border-b border-border p-4">
          <Select
            aria-label="Invitation status"
            className="w-56"
            value={status}
            onChange={(e) => setParam('status', e.target.value)}
          >
            <option value="pending">Pending</option>
            <option value="accepted">Accepted</option>
            <option value="expired">Expired</option>
            <option value="revoked">Revoked</option>
            <option value="all">All</option>
          </Select>
        </div>
        <QueryState
          query={query}
          empty={(d) => d.data.length === 0}
          emptyState={
            <EmptyState icon={Mail} title={`No ${status === 'all' ? '' : `${status} `}invitations`} />
          }
        >
          {(d) => (
            <>
              <DataTable caption="Invitations" columns={columns} rows={d.data} />
              <Pagination meta={d.meta} onPage={(p) => setParam('page', String(p))} noun="invitations" />
            </>
          )}
        </QueryState>
      </Panel>
      {manage && drawerOpen ? (
        <InviteDrawer
          initialType={params.get('type') === 'family' ? 'family' : 'staff'}
          onClose={closeDrawer}
          onSent={refresh}
        />
      ) : null}
      <ConfirmDialog
        open={Boolean(revoking)}
        onOpenChange={(o) => {
          if (!o) {
            setRevoking(null);
            setError(null);
          }
        }}
        title="Revoke this invitation?"
        tone="danger"
        confirmLabel="Revoke"
        loading={busy}
        error={error}
        onConfirm={revoke}
      >
        The link sent to {revoking?.email} will stop working immediately.
      </ConfirmDialog>
    </>
  );
}

/** @param {{ initialType: 'staff'|'family', onClose: () => void, onSent: () => any }} props */
function InviteDrawer({ initialType, onClose, onSent }) {
  const { school, can } = useSchool();
  const roles = useRoles(school.id);
  const toast = useToast();
  const [type, setType] = useState(initialType);
  const [email, setEmail] = useState('');
  const [title, setTitle] = useState('');
  const [selectedRoles, setSelectedRoles] = useState(/** @type {string[]} */ (['teacher']));
  const [students, setStudents] = useState([]);
  const [relationship, setRelationship] = useState('parent');
  const [errors, setErrors] = useState(/** @type {Record<string, string>} */ ({}));
  const [busy, setBusy] = useState(false);
  const staffRoles = (roles.data?.roles ?? []).filter((r) => r.key !== 'guardian');

  const submit = async (e) => {
    e.preventDefault();
    /** @type {Record<string, string>} */
    const errs = {};
    const parsedEmail = emailSchema.safeParse(email);
    if (!parsedEmail.success) errs.email = 'Enter a valid email address.';
    if (type === 'staff' && selectedRoles.length === 0) errs.roles = 'Choose at least one role.';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      const body =
        type === 'family'
          ? {
              email,
              roles: ['guardian'],
              ...(students.length
                ? { studentLinks: students.map((s) => ({ studentId: s.id, relationship })) }
                : {}),
            }
          : { email, roles: selectedRoles, ...(title ? { title } : {}) };
      await api(`/schools/${school.id}/invitations`, { method: 'POST', body });
      await onSent();
      toast(`Invitation sent to ${parsedEmail.success ? parsedEmail.data : email}`);
      onClose();
    } catch (err) {
      setErrors({ ...(err.fieldErrors ?? {}), _form: err.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Drawer
      open
      onOpenChange={(o) => !o && onClose()}
      title="Invite people"
      description="They receive an email link to create an account or join with an existing one."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="invite-form" loading={busy}>
            Send invitation
          </Button>
        </>
      }
    >
      <form id="invite-form" onSubmit={submit} className="flex flex-col gap-5" noValidate>
        {errors._form ? <InlineAlert tone="danger">{errors._form}</InlineAlert> : null}
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-label font-medium">Who are you inviting?</legend>
          <div className="grid grid-cols-2 gap-2">
            {[
              { value: 'staff', label: 'Staff member' },
              { value: 'family', label: 'Parent or guardian' },
            ].map((o) => (
              <label
                key={o.value}
                className={`flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2.5 ${type === o.value ? 'border-navy-800 bg-navy-100' : 'border-border-strong'}`}
              >
                <input
                  type="radio"
                  name="invite-type"
                  value={o.value}
                  checked={type === o.value}
                  onChange={() => setType(/** @type {any} */ (o.value))}
                  className="accent-[#16305A]"
                />
                {o.label}
              </label>
            ))}
          </div>
        </fieldset>
        <FormField label="Email" required error={errors.email}>
          <TextInput type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </FormField>
        {type === 'staff' ? (
          <>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-label font-medium">Roles</legend>
              {errors.roles ? <p className="text-body-sm font-medium text-red-700">{errors.roles}</p> : null}
              {staffRoles.map((r) => (
                <Checkbox
                  key={r.key}
                  label={r.name}
                  description={r.description}
                  checked={selectedRoles.includes(r.key)}
                  onCheckedChange={(v) =>
                    setSelectedRoles((s) => (v ? [...s, r.key] : s.filter((k) => k !== r.key)))
                  }
                />
              ))}
            </fieldset>
            <FormField label="Job title" hint="Shown to colleagues, for example School nurse (optional)">
              <TextInput value={title} onChange={(e) => setTitle(e.target.value)} />
            </FormField>
          </>
        ) : (
          <>
            {can('student.write') ? (
              <>
                <FormField
                  label="Children to link"
                  hint="Linked when the invitation is accepted. You can also link children later."
                >
                  <StudentPicker schoolId={school.id} value={students} onChange={setStudents} />
                </FormField>
                {students.length ? (
                  <FormField label="Relationship">
                    <Select value={relationship} onChange={(e) => setRelationship(e.target.value)}>
                      {GUARDIAN_RELATIONSHIPS.map((r) => (
                        <option key={r} value={r}>
                          {humanize(r)}
                        </option>
                      ))}
                    </Select>
                  </FormField>
                ) : null}
              </>
            ) : (
              <InlineAlert tone="info">
                A nurse or administrator can link this family member to children after they join.
              </InlineAlert>
            )}
          </>
        )}
      </form>
    </Drawer>
  );
}
