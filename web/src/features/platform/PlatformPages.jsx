import { Suspense } from 'react';
import { useEffect, useMemo, useState } from 'react';
import { Outlet, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Plus, Users } from 'lucide-react';
import { SCHOOL_STATUSES, SUBSCRIPTION_PLANS, emailSchema } from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { useAuth } from '../../lib/auth.jsx';
import { formatDate, formatDateTime, humanize, personName, timeZones } from '../../lib/format.js';
import { usePaged } from '../../lib/queries.js';
import { platformNav } from '../../lib/navigation.js';
import { AppShell } from '../../components/layout/AppShell.jsx';
import {
  Breadcrumbs,
  Button,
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
  Skeleton,
  TextInput,
  useToast,
} from '../../components/ui/index.js';
import { NotFoundPage } from '../routing.jsx';
import { AuditLogView } from '../audit/AuditLogView.jsx';

/** Platform console for super admins. The API enforces access; the UI only hides it from others. */
export function PlatformLayout() {
  const { user } = useAuth();
  if (user?.platformRole !== 'super_admin') return <NotFoundPage />;
  return (
    <AppShell nav={platformNav} currentSchool={null}>
      <Suspense fallback={<Skeleton className="h-96" />}>
        <Outlet />
      </Suspense>
    </AppShell>
  );
}

/** Search box bound to the `q` URL parameter (debounced). */
function useSearchParam(params, setParam) {
  const [text, setText] = useState(params.get('q') ?? '');
  useEffect(() => {
    const t = setTimeout(() => {
      if ((params.get('q') ?? '') !== text.trim()) setParam('q', text.trim());
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);
  return [text, setText];
}

function useParamSetter() {
  const [params, setParams] = useSearchParams();
  const setParam = (k, v) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    if (k !== 'page') next.delete('page');
    setParams(next, { replace: true });
  };
  return { params, setParam };
}

export function PlatformSchoolsPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { params, setParam } = useParamSetter();
  const [text, setText] = useSearchParam(params, setParam);
  const query = usePaged(['platform', 'schools'], '/platform/schools', {
    q: params.get('q') || undefined,
    status: params.get('status') || undefined,
    page: Number(params.get('page') ?? 1),
    limit: 25,
  });
  const filtered = Boolean(params.get('q') || params.get('status'));
  const columns = [
    { key: 'name', header: 'School', render: (s) => s.name },
    { key: 'slug', header: 'Slug', render: (s) => <span className="font-mono">{s.slug}</span> },
    { key: 'timezone', header: 'Time zone', render: (s) => s.timezone },
    { key: 'status', header: 'Status', render: (s) => <StatusChip status={s.status} /> },
    { key: 'createdAt', header: 'Created', render: (s) => formatDate(s.createdAt) },
  ];
  return (
    <>
      <PageHeader
        title="Schools"
        description="Every school on the platform."
        actions={
          <Button icon={Plus} onClick={() => setParam('new', '1')}>
            Onboard a school
          </Button>
        }
      />
      <Panel padded={false}>
        <div className="flex flex-wrap gap-3 border-b border-border p-4">
          <SearchInput
            label="Search by name or slug"
            className="min-w-64 flex-1"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <Select
            aria-label="Status"
            className="w-44"
            value={params.get('status') ?? ''}
            onChange={(e) => setParam('status', e.target.value)}
          >
            <option value="">All statuses</option>
            {SCHOOL_STATUSES.map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </Select>
        </div>
        <QueryState
          query={query}
          empty={(d) => d.data.length === 0}
          emptyState={
            <EmptyState
              icon={Building2}
              title={filtered ? 'No schools match' : 'No schools yet'}
              description={filtered ? undefined : 'Onboard the first school to invite its administrator.'}
            />
          }
        >
          {(d) => (
            <>
              <DataTable
                caption="Schools"
                columns={columns}
                rows={d.data}
                onRowClick={(s) => navigate(`/platform/schools/${s.id}`)}
                rowLabel={(s) => `Open ${s.name}`}
              />
              <Pagination meta={d.meta} onPage={(p) => setParam('page', String(p))} noun="schools" />
            </>
          )}
        </QueryState>
      </Panel>
      {params.get('new') === '1' ? (
        <OnboardDrawer
          onClose={() => setParam('new', '')}
          onDone={async (r) => {
            await qc.invalidateQueries({ queryKey: ['platform', 'schools'] });
            toast(`${r.school.name} created. Invitation sent to ${r.invitation.email}.`);
            navigate(`/platform/schools/${r.school.id}`);
          }}
        />
      ) : null}
    </>
  );
}

const slugify = (s) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);

const slugValid = (s) =>
  /^[a-z0-9-]{1,60}$/.test(s) && !s.startsWith('-') && !s.endsWith('-') && !s.includes('--');

function OnboardDrawer({ onClose, onDone }) {
  const zones = useMemo(timeZones, []);
  const [form, setForm] = useState({
    name: '',
    slug: '',
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    adminEmail: '',
    adminTitle: '',
    plan: 'trial',
  });
  const [slugTouched, setSlugTouched] = useState(false);
  const [errors, setErrors] = useState(/** @type {Record<string, string>} */ ({}));
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    /** @type {Record<string, string>} */
    const errs = {};
    if (!form.name.trim()) errs['school.name'] = 'Enter the school name.';
    if (!slugValid(form.slug)) errs['school.slug'] = 'Lowercase letters, numbers and single hyphens.';
    if (!emailSchema.safeParse(form.adminEmail).success) errs['admin.email'] = 'Enter a valid email address.';
    if (Object.keys(errs).length) return setErrors(errs);
    setBusy(true);
    setErrors({});
    try {
      const r = await api('/platform/schools', {
        method: 'POST',
        body: {
          school: { name: form.name.trim(), slug: form.slug, timezone: form.timezone },
          admin: {
            email: form.adminEmail,
            ...(form.adminTitle.trim() ? { title: form.adminTitle.trim() } : {}),
          },
          subscription: { plan: form.plan },
        },
      });
      await onDone(r);
    } catch (err) {
      setErrors({ ...(err.fieldErrors ?? {}), _form: err.message });
      setBusy(false);
    }
  };

  return (
    <Drawer
      open
      onOpenChange={(o) => !o && onClose()}
      title="Onboard a school"
      description="Creates the school and emails an invitation to its first administrator."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="onboard" loading={busy}>
            Create school
          </Button>
        </>
      }
    >
      <form id="onboard" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {errors._form ? <InlineAlert tone="danger">{errors._form}</InlineAlert> : null}
        <FormField label="School name" required error={errors['school.name']}>
          <TextInput
            value={form.name}
            onChange={(e) =>
              setForm((f) => ({
                ...f,
                name: e.target.value,
                slug: slugTouched ? f.slug : slugify(e.target.value),
              }))
            }
          />
        </FormField>
        <FormField label="Slug" required hint="Short unique identifier" error={errors['school.slug']}>
          <TextInput
            className="font-mono"
            value={form.slug}
            onChange={(e) => {
              setSlugTouched(true);
              setForm((f) => ({ ...f, slug: e.target.value }));
            }}
          />
        </FormField>
        <FormField label="Time zone" required error={errors['school.timezone']}>
          <Select value={form.timezone} onChange={set('timezone')}>
            {zones.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Plan" error={errors['subscription.plan']}>
          <Select value={form.plan} onChange={set('plan')}>
            {SUBSCRIPTION_PLANS.map((p) => (
              <option key={p} value={p}>
                {humanize(p)}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Administrator email" required error={errors['admin.email']}>
          <TextInput type="email" value={form.adminEmail} onChange={set('adminEmail')} />
        </FormField>
        <FormField label="Administrator job title" error={errors['admin.title']}>
          <TextInput value={form.adminTitle} onChange={set('adminTitle')} />
        </FormField>
      </form>
    </Drawer>
  );
}

const STATUS_ACTIONS = {
  onboarding: [
    { to: 'active', label: 'Activate' },
    { to: 'closed', label: 'Close', danger: true },
  ],
  active: [
    { to: 'suspended', label: 'Suspend', danger: true },
    { to: 'closed', label: 'Close', danger: true },
  ],
  suspended: [
    { to: 'active', label: 'Reactivate' },
    { to: 'closed', label: 'Close', danger: true },
  ],
  closed: [{ to: 'active', label: 'Reopen' }],
};
const STATUS_EFFECT = {
  active: 'Members can sign in to the school and use it normally.',
  suspended: 'Members lose access to the school until it is reactivated. No data is deleted.',
  closed: 'The school is closed and its members lose access. No data is deleted.',
};

export function PlatformSchoolPage() {
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const school = useQuery({
    queryKey: ['platform', 'school', id],
    queryFn: () => api(`/platform/schools/${id}`),
  });
  const [pending, setPending] = useState(/** @type {any} */ (null));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const change = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/platform/schools/${id}`, { method: 'PATCH', body: { status: pending.to } });
      await qc.invalidateQueries({ queryKey: ['platform'] });
      toast('School status updated');
      setPending(null);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Breadcrumbs
        items={[{ label: 'Schools', to: '/platform' }, { label: school.data?.name ?? 'School' }]}
      />
      <QueryState query={school}>
        {(s) => (
          <>
            <PageHeader
              title={s.name}
              description={`Created ${formatDate(s.createdAt)}`}
              actions={(STATUS_ACTIONS[s.status] ?? []).map((a) => (
                <Button key={a.to} variant={a.danger ? 'danger' : 'secondary'} onClick={() => setPending(a)}>
                  {a.label}
                </Button>
              ))}
            />
            <div className="grid gap-6 xl:grid-cols-2">
              <Panel title="School">
                <DescriptionList
                  items={[
                    { label: 'Status', value: <StatusChip status={s.status} /> },
                    { label: 'Slug', value: s.slug, mono: true },
                    { label: 'Time zone', value: s.timezone },
                    { label: 'Contact email', value: s.contact?.email || null },
                    { label: 'Contact phone', value: s.contact?.phone || null },
                    { label: 'City', value: s.address?.city || null },
                  ]}
                />
              </Panel>
              <Panel title="Subscription">
                {s.subscription ? (
                  <DescriptionList
                    items={[
                      { label: 'Plan', value: humanize(s.subscription.plan) },
                      { label: 'Status', value: <StatusChip status={s.subscription.status} /> },
                      { label: 'Seats', value: s.subscription.seats },
                    ]}
                  />
                ) : (
                  <p className="text-body-sm text-text-muted">No subscription record.</p>
                )}
                <p className="mt-4 text-body-sm text-text-muted">
                  Billing is not connected yet; plans are recorded for reference only.
                </p>
              </Panel>
            </div>
            <section className="flex flex-col gap-3">
              <h2 className="text-h2 font-semibold">Recent activity</h2>
              <AuditLogView
                path="/platform/audit-logs"
                extraFilters={{ schoolId: s.id }}
                timeZone={s.timezone}
                queryKey={['platform', 'audit', s.id]}
              />
            </section>
            <ConfirmDialog
              open={Boolean(pending)}
              onOpenChange={(o) => !o && setPending(null)}
              title={pending ? `${pending.label} ${s.name}?` : ''}
              confirmLabel={pending?.label ?? ''}
              tone={pending?.danger ? 'danger' : 'primary'}
              loading={busy}
              error={error}
              onConfirm={change}
            >
              {pending ? STATUS_EFFECT[pending.to] : null}
            </ConfirmDialog>
          </>
        )}
      </QueryState>
    </>
  );
}

export function PlatformUsersPage() {
  const { user: me } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const { params, setParam } = useParamSetter();
  const [text, setText] = useSearchParam(params, setParam);
  const query = usePaged(['platform', 'users'], '/platform/users', {
    q: params.get('q') || undefined,
    page: Number(params.get('page') ?? 1),
    limit: 25,
  });
  const [pending, setPending] = useState(/** @type {any} */ (null));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [mfaReset, setMfaReset] = useState(/** @type {any} */ (null));
  const [reason, setReason] = useState('');

  const resetMfa = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/platform/users/${mfaReset.id}/mfa-reset`, { method: 'POST', body: { reason } });
      await qc.invalidateQueries({ queryKey: ['platform', 'users'] });
      toast('Two-step sign-in reset. They were signed out everywhere.');
      setMfaReset(null);
      setReason('');
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const change = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/platform/users/${pending.id}`, {
        method: 'PATCH',
        body: { status: pending.status === 'active' ? 'deactivated' : 'active' },
      });
      await qc.invalidateQueries({ queryKey: ['platform', 'users'] });
      toast(pending.status === 'active' ? 'Account deactivated' : 'Account reactivated');
      setPending(null);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const columns = [
    { key: 'name', header: 'Name', render: (u) => personName(u) || '—' },
    { key: 'email', header: 'Email', render: (u) => u.email },
    { key: 'status', header: 'Status', render: (u) => <StatusChip status={u.status} /> },
    { key: 'verified', header: 'Email verified', render: (u) => (u.emailVerified ? 'Yes' : 'No') },
    { key: 'mfa', header: 'Two-step sign-in', render: (u) => (u.mfaEnabled ? 'On' : 'Off') },
    { key: 'lastLoginAt', header: 'Last sign-in', render: (u) => formatDateTime(u.lastLoginAt) },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      render: (u) =>
        u.id === me?.id ? (
          <span className="text-body-sm text-text-muted">You</span>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button
              variant={u.status === 'active' ? 'tertiary' : 'secondary'}
              size="sm"
              onClick={() => setPending(u)}
            >
              {u.status === 'active' ? 'Deactivate' : 'Reactivate'}
            </Button>
            {u.mfaEnabled ? (
              <Button variant="tertiary" size="sm" onClick={() => setMfaReset(u)}>
                Reset two-step sign-in
              </Button>
            ) : null}
          </div>
        ),
    },
  ];

  return (
    <>
      <PageHeader title="Users" description="Accounts across all schools. Only identity fields are shown." />
      <Panel padded={false}>
        <div className="border-b border-border p-4">
          <SearchInput
            label="Search by name or email"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
        <QueryState
          query={query}
          empty={(d) => d.data.length === 0}
          emptyState={<EmptyState icon={Users} title="No users match" />}
        >
          {(d) => (
            <>
              <DataTable caption="Users" columns={columns} rows={d.data} />
              <Pagination meta={d.meta} onPage={(p) => setParam('page', String(p))} noun="users" />
            </>
          )}
        </QueryState>
      </Panel>
      <ConfirmDialog
        open={Boolean(pending)}
        onOpenChange={(o) => !o && setPending(null)}
        title={
          pending ? `${pending.status === 'active' ? 'Deactivate' : 'Reactivate'} ${pending.email}?` : ''
        }
        confirmLabel={pending?.status === 'active' ? 'Deactivate' : 'Reactivate'}
        tone={pending?.status === 'active' ? 'danger' : 'primary'}
        loading={busy}
        error={error}
        onConfirm={change}
      >
        {pending?.status === 'active'
          ? 'They are signed out everywhere and cannot sign in until reactivated.'
          : 'They will be able to sign in again.'}
      </ConfirmDialog>
      <ConfirmDialog
        open={Boolean(mfaReset)}
        onOpenChange={(o) => {
          if (!o) {
            setMfaReset(null);
            setReason('');
            setError(null);
          }
        }}
        title={mfaReset ? `Reset two-step sign-in for ${mfaReset.email}?` : ''}
        confirmLabel="Reset two-step sign-in"
        tone="danger"
        loading={busy}
        error={error}
        onConfirm={resetMfa}
      >
        <p className="mb-3">
          Only after you have confirmed who they are (for example by calling back the school office). They are
          signed out everywhere and set it up again at their next sign-in.
        </p>
        <FormField label="Reason (recorded in the audit log)" required>
          <TextInput value={reason} onChange={(e) => setReason(e.target.value)} />
        </FormField>
      </ConfirmDialog>
    </>
  );
}

export function PlatformAuditPage() {
  return (
    <>
      <PageHeader
        title="Security & audit"
        description="Platform-wide audit trail: sign-ins, onboarding, account changes and school activity."
      />
      <AuditLogView
        path="/platform/audit-logs"
        timeZone={undefined}
        queryKey={['platform', 'audit', 'all']}
      />
    </>
  );
}
