import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { TASK_PRIORITIES, taskCreateSchema, taskUpdateSchema } from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Button,
  Drawer,
  FormField,
  InlineAlert,
  Select,
  TextArea,
  TextInput,
} from '../../components/ui/index.js';
import { useStructure } from '../people/hooks.js';
import { TASK_PRIORITY, TASK_SOURCE, useAction } from '../operations/common.jsx';

const plusDays = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

export const useAssignees = (schoolId, enabled = true) =>
  useQuery({
    queryKey: ['tasks', schoolId, 'assignees'],
    queryFn: () => api(`/schools/${schoolId}/tasks/assignees`),
    enabled,
    staleTime: 60_000,
  });

/**
 * Create a task (optionally from a source such as an incident follow-up or an insight suggestion), or
 * edit one. The server checks the owner, department and source again.
 * @param {{ open: boolean, onClose: () => void, task?: any, initial?: { title?: string, description?: string, source?: { kind: string, refId: string|null } }, onSaved?: (task: any) => void }} props
 */
export function TaskFormDrawer({ open, onClose, task, initial, onSaved }) {
  const { school } = useSchool();
  const qc = useQueryClient();
  const assignees = useAssignees(school.id, open);
  const departments = useStructure(school.id, 'departments', open);
  const editing = Boolean(task);
  const blank = () => ({
    title: task?.title ?? initial?.title ?? '',
    description: task?.description ?? initial?.description ?? '',
    ownerId: task?.owner.id ?? '',
    departmentId: task?.departmentId ?? '',
    priority: task?.priority ?? 'medium',
    dueDate: task?.dueDate ?? plusDays(7),
  });
  const [form, setForm] = useState(blank);
  const { run, busy, errors, error, reset } = useAction();
  useEffect(() => {
    if (open) {
      setForm(blank());
      reset();
    }
    // Reset only when the drawer opens for a different task or source.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, task?.id, initial?.source?.refId, initial?.title]);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const source = initial?.source ?? { kind: 'manual', refId: null };

  const save = async () => {
    const values = { ...form, departmentId: form.departmentId || null };
    let out;
    if (editing) {
      const changed = Object.fromEntries(
        Object.entries(values).filter(([k, v]) => {
          const before = k === 'ownerId' ? task.owner.id : task[k];
          return (before ?? null) !== (v ?? null);
        }),
      );
      out = await run(
        taskUpdateSchema,
        changed,
        (body) => api(`/schools/${school.id}/tasks/${task.id}`, { method: 'PATCH', body }),
        'Task updated',
      );
    } else {
      out = await run(
        taskCreateSchema,
        { ...values, source },
        (body) => api(`/schools/${school.id}/tasks`, { method: 'POST', body }),
        'Task created',
      );
    }
    if (!out) return;
    await qc.invalidateQueries({ queryKey: ['tasks', school.id] });
    if (source.kind === 'activity_insight') await qc.invalidateQueries({ queryKey: ['insights', school.id] });
    onSaved?.(out);
    onClose();
  };

  return (
    <Drawer
      open={open}
      onOpenChange={(o) => (o ? null : onClose())}
      title={editing ? 'Edit task' : 'New task'}
      description={!editing && source.kind !== 'manual' ? TASK_SOURCE[source.kind] : undefined}
      footer={
        <Button loading={busy} onClick={save}>
          {editing ? 'Save changes' : 'Create task'}
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        {error ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
        {errors._form ? <InlineAlert tone="danger">{errors._form}</InlineAlert> : null}
        <InlineAlert tone="info">
          Keep task text operational. Do not write medical details here; link to the student record instead.
        </InlineAlert>
        <FormField label="Title" required error={errors.title}>
          <TextInput value={form.title} maxLength={200} onChange={set('title')} />
        </FormField>
        <FormField label="Details" error={errors.description}>
          <TextArea rows={4} value={form.description} maxLength={4000} onChange={set('description')} />
        </FormField>
        <FormField label="Owner" required error={errors.ownerId}>
          <Select value={form.ownerId} onChange={set('ownerId')}>
            <option value="">Choose a person</option>
            {(assignees.data ?? []).map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.name}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Department" error={errors.departmentId}>
          <Select value={form.departmentId} onChange={set('departmentId')}>
            <option value="">No department</option>
            {(departments.data ?? []).map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
        </FormField>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField label="Priority" required error={errors.priority}>
            <Select value={form.priority} onChange={set('priority')}>
              {TASK_PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {TASK_PRIORITY[p].label}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label="Due date" required error={errors.dueDate}>
            <TextInput type="date" value={form.dueDate} onChange={set('dueDate')} />
          </FormField>
        </div>
        {errors['source.refId'] ? <InlineAlert tone="danger">{errors['source.refId']}</InlineAlert> : null}
      </div>
    </Drawer>
  );
}
