import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, KeyRound, Plus } from 'lucide-react';
import { api } from '../../lib/api.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Button,
  ConfirmDialog,
  Drawer,
  FormField,
  InlineAlert,
  PageHeader,
  Panel,
  QueryState,
  Tag,
  TextArea,
  TextInput,
  useToast,
} from '../../components/ui/index.js';
import { PermissionPicker } from './PermissionPicker.jsx';

const EMPTY = { key: 'custom_', name: '', description: '', permissions: [] };

export function RolesPage() {
  const { school, can } = useSchool();
  const qc = useQueryClient();
  const toast = useToast();
  const path = `/schools/${school.id}/roles`;
  const query = useQuery({ queryKey: ['roles', school.id], queryFn: () => api(path) });
  const [openKey, setOpenKey] = useState(/** @type {string | null} */ (null));
  const [editing, setEditing] = useState(/** @type {any} */ (null));
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState(/** @type {Record<string, string>} */ ({}));
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(/** @type {any} */ (null));
  const [deleteError, setDeleteError] = useState(null);
  const manage = can('role.manage');

  const edit = (role) => {
    setEditing(role ?? {});
    setErrors({});
    setForm(
      role
        ? {
            key: role.key,
            name: role.name,
            description: role.description ?? '',
            permissions: role.permissions,
          }
        : EMPTY,
    );
  };
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    try {
      const body = { name: form.name, description: form.description, permissions: form.permissions };
      if (editing?.id) await api(`${path}/${editing.id}`, { method: 'PATCH', body });
      else await api(path, { method: 'POST', body: { ...body, key: form.key } });
      await qc.invalidateQueries({ queryKey: ['roles', school.id] });
      toast(editing?.id ? 'Role updated' : 'Role created');
      setEditing(null);
    } catch (err) {
      setErrors({ ...(err.fieldErrors ?? {}), _form: err.message });
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    setBusy(true);
    try {
      await api(`${path}/${deleting.id}`, { method: 'DELETE' });
      await qc.invalidateQueries({ queryKey: ['roles', school.id] });
      toast('Role deleted');
      setDeleting(null);
    } catch (err) {
      setDeleteError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Roles & permissions"
        description="System roles cover most schools. Custom roles and per-person overrides adjust access when needed."
        actions={
          manage ? (
            <Button icon={Plus} onClick={() => edit(null)}>
              Create custom role
            </Button>
          ) : null
        }
      />
      <QueryState query={query}>
        {(data) => (
          <Panel padded={false}>
            <ul className="divide-y divide-border">
              {data.roles.map((role) => {
                const expanded = openKey === role.key;
                return (
                  <li key={role.key}>
                    <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                      <button
                        type="button"
                        aria-expanded={expanded}
                        onClick={() => setOpenKey(expanded ? null : role.key)}
                        className="flex flex-1 items-center gap-2 text-left"
                      >
                        {expanded ? (
                          <ChevronDown aria-hidden="true" className="size-4" />
                        ) : (
                          <ChevronRight aria-hidden="true" className="size-4" />
                        )}
                        <KeyRound aria-hidden="true" className="size-4 text-text-muted" />
                        <span className="font-semibold">{role.name}</span>
                        <Tag tone={role.system ? 'navy' : 'neutral'}>{role.system ? 'System' : 'Custom'}</Tag>
                        <span className="text-body-sm text-text-muted">
                          {role.permissions.length} permissions
                        </span>
                      </button>
                      {manage && !role.system ? (
                        <div className="flex gap-2">
                          <Button size="sm" variant="secondary" onClick={() => edit(role)}>
                            Edit
                          </Button>
                          <Button size="sm" variant="tertiary" onClick={() => setDeleting(role)}>
                            Delete
                          </Button>
                        </div>
                      ) : null}
                    </div>
                    {expanded ? (
                      <div className="border-t border-border bg-canvas px-10 py-3">
                        {role.description ? (
                          <p className="mb-2 text-body-sm text-text-muted">{role.description}</p>
                        ) : null}
                        <ul className="flex flex-wrap gap-1.5">
                          {role.permissions.map((p) => (
                            <li key={p}>
                              <Tag className="font-mono">{p}</Tag>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </Panel>
        )}
      </QueryState>
      <Drawer
        open={Boolean(editing)}
        onOpenChange={(o) => !o && setEditing(null)}
        width="lg"
        title={editing?.id ? 'Edit custom role' : 'Create custom role'}
        description="Grant only what the role needs. Sensitive permissions expose student health information."
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button type="submit" form="role-form" loading={busy}>
              Save role
            </Button>
          </>
        }
      >
        <form id="role-form" onSubmit={save} className="flex flex-col gap-4" noValidate>
          {errors._form ? <InlineAlert tone="danger">{errors._form}</InlineAlert> : null}
          {!editing?.id ? (
            <FormField
              label="Key"
              required
              hint="Starts with custom_, lowercase letters, numbers and underscores. Cannot be changed later."
              error={errors.key}
            >
              <TextInput
                className="font-mono"
                value={form.key}
                onChange={(e) => setForm((f) => ({ ...f, key: e.target.value }))}
              />
            </FormField>
          ) : null}
          <FormField label="Name" required error={errors.name}>
            <TextInput value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
          </FormField>
          <FormField label="Description" error={errors.description}>
            <TextArea
              maxLength={300}
              value={form.description}
              onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
            />
          </FormField>
          {query.data ? (
            <PermissionPicker
              catalog={query.data.permissions}
              selected={form.permissions}
              onChange={(permissions) => setForm((f) => ({ ...f, permissions }))}
            />
          ) : null}
        </form>
      </Drawer>
      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(o) => {
          if (!o) {
            setDeleting(null);
            setDeleteError(null);
          }
        }}
        title={`Delete ${deleting?.name ?? 'role'}?`}
        tone="danger"
        confirmLabel="Delete role"
        loading={busy}
        error={deleteError}
        onConfirm={remove}
      >
        A role that is still assigned to members cannot be deleted.
      </ConfirmDialog>
    </>
  );
}
