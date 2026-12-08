import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Shapes, Trash2 } from 'lucide-react';
import {
  GRADES,
  GROUP_KINDS,
  classroomInputSchema,
  departmentInputSchema,
  groupInputSchema,
} from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { gradeLabel, humanize } from '../../lib/format.js';
import { validate } from '../../lib/forms.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Button,
  ConfirmDialog,
  DataTable,
  Drawer,
  EmptyState,
  FormField,
  IconButton,
  InlineAlert,
  PageHeader,
  Panel,
  QueryState,
  Select,
  TextInput,
  useToast,
} from '../../components/ui/index.js';

const KINDS = {
  classrooms: {
    title: 'Classrooms',
    noun: 'classroom',
    schema: classroomInputSchema,
    empty: { name: '', grade: '', academicYear: '' },
    toBody: (f) => ({
      name: f.name,
      grade: f.grade || null,
      ...(f.academicYear ? { academicYear: f.academicYear } : {}),
    }),
    columns: [
      { key: 'name', header: 'Name' },
      { key: 'grade', header: 'Grade', render: (r) => gradeLabel(r.grade) },
      { key: 'academicYear', header: 'Academic year', render: (r) => r.academicYear ?? '—' },
    ],
  },
  groups: {
    title: 'Groups',
    noun: 'group',
    schema: groupInputSchema,
    empty: { name: '', kind: 'custom' },
    toBody: (f) => ({ name: f.name, kind: f.kind }),
    columns: [
      { key: 'name', header: 'Name' },
      { key: 'kind', header: 'Kind', render: (r) => humanize(r.kind) },
    ],
  },
  departments: {
    title: 'Departments',
    noun: 'department',
    schema: departmentInputSchema,
    empty: { name: '' },
    toBody: (f) => ({ name: f.name }),
    columns: [{ key: 'name', header: 'Name' }],
  },
};

export function StructurePage() {
  return (
    <>
      <PageHeader
        title="Classes & groups"
        description="Classrooms and groups decide which students teachers and staff can see. Departments organise staff."
      />
      <StructureSection kind="classrooms" />
      <StructureSection kind="groups" />
      <StructureSection kind="departments" />
    </>
  );
}

function StructureSection({ kind }) {
  const def = KINDS[kind];
  const { school, can } = useSchool();
  const qc = useQueryClient();
  const toast = useToast();
  const path = `/schools/${school.id}/${kind}`;
  const query = useQuery({ queryKey: [kind, school.id], queryFn: () => api(path) });
  const [editing, setEditing] = useState(/** @type {any} */ (null));
  const [deleting, setDeleting] = useState(/** @type {any} */ (null));
  const [form, setForm] = useState(def.empty);
  const [errors, setErrors] = useState(/** @type {Record<string, string>} */ ({}));
  const [busy, setBusy] = useState(false);
  const [deleteError, setDeleteError] = useState(null);
  const manage = can('school.manage');

  const open = (item) => {
    setEditing(item ?? {});
    setErrors({});
    setForm(
      item
        ? { ...def.empty, ...Object.fromEntries(Object.entries(item).map(([k, v]) => [k, v ?? ''])) }
        : def.empty,
    );
  };
  const refresh = () => qc.invalidateQueries({ queryKey: [kind, school.id] });

  const save = async (e) => {
    e.preventDefault();
    const body = def.toBody(form);
    const v = validate(def.schema, body);
    if (!v.ok) return setErrors(v.errors);
    setBusy(true);
    try {
      if (editing?.id) await api(`${path}/${editing.id}`, { method: 'PATCH', body });
      else await api(path, { method: 'POST', body });
      await refresh();
      toast(editing?.id ? `${def.title.slice(0, -1)} updated` : `${def.title.slice(0, -1)} created`);
      setEditing(null);
    } catch (err) {
      setErrors({ ...(err.fieldErrors ?? {}), _form: err.message });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    setDeleteError(null);
    try {
      await api(`${path}/${deleting.id}`, { method: 'DELETE' });
      await refresh();
      toast(`${def.title.slice(0, -1)} deleted`);
      setDeleting(null);
    } catch (err) {
      setDeleteError(err);
    } finally {
      setBusy(false);
    }
  };

  const columns = [
    ...def.columns,
    ...(manage
      ? [
          {
            key: 'actions',
            header: 'Actions',
            className: 'w-28 text-right',
            render: (r) => (
              <div className="flex justify-end gap-1">
                <IconButton label={`Edit ${r.name}`} icon={Pencil} onClick={() => open(r)} />
                <IconButton label={`Delete ${r.name}`} icon={Trash2} onClick={() => setDeleting(r)} />
              </div>
            ),
          },
        ]
      : []),
  ];
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <Panel
      title={def.title}
      padded={false}
      actions={
        manage ? (
          <Button size="sm" icon={Plus} onClick={() => open(null)}>
            Add {def.noun}
          </Button>
        ) : null
      }
    >
      <QueryState
        query={query}
        empty={(d) => d.length === 0}
        emptyState={
          <EmptyState
            icon={Shapes}
            title={`No ${def.noun}s yet`}
            description={manage ? `Add a ${def.noun} to start organising your school.` : undefined}
          />
        }
      >
        {(rows) => <DataTable caption={def.title} columns={columns} rows={rows} />}
      </QueryState>
      <Drawer
        open={Boolean(editing)}
        onOpenChange={(o) => !o && setEditing(null)}
        title={editing?.id ? `Edit ${def.noun}` : `Add ${def.noun}`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button type="submit" form={`${kind}-form`} loading={busy}>
              Save
            </Button>
          </>
        }
      >
        <form id={`${kind}-form`} onSubmit={save} className="flex flex-col gap-4" noValidate>
          {errors._form ? <InlineAlert tone="danger">{errors._form}</InlineAlert> : null}
          <FormField label="Name" required error={errors.name}>
            <TextInput value={form.name} onChange={set('name')} />
          </FormField>
          {kind === 'classrooms' ? (
            <>
              <FormField label="Grade" error={errors.grade}>
                <Select value={form.grade} onChange={set('grade')}>
                  <option value="">Not set</option>
                  {GRADES.map((g) => (
                    <option key={g} value={g}>
                      {gradeLabel(g)}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label="Academic year" hint="For example 2026-2027" error={errors.academicYear}>
                <TextInput value={form.academicYear} onChange={set('academicYear')} placeholder="2026-2027" />
              </FormField>
            </>
          ) : null}
          {kind === 'groups' ? (
            <FormField label="Kind" error={errors.kind}>
              <Select value={form.kind} onChange={set('kind')}>
                {GROUP_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {humanize(k)}
                  </option>
                ))}
              </Select>
            </FormField>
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
        title={`Delete ${deleting?.name ?? ''}?`}
        confirmLabel="Delete"
        tone="danger"
        loading={busy}
        error={deleteError}
        onConfirm={remove}
      >
        This cannot be undone. A {def.noun} that still has students or staff assigned cannot be deleted.
      </ConfirmDialog>
    </Panel>
  );
}
