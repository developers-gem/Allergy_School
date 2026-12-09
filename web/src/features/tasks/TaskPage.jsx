import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { Pencil } from 'lucide-react';
import { taskAttachmentSchema, taskCommentSchema, taskStatusSchema } from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { formatDateTime, humanize } from '../../lib/format.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Breadcrumbs,
  Button,
  ConfirmDialog,
  DescriptionList,
  FormField,
  InlineAlert,
  PageHeader,
  Panel,
  QueryState,
  Skeleton,
  Tag,
  TextArea,
} from '../../components/ui/index.js';
import { FileList, FileUploader } from '../clinical/FileUploader.jsx';
import {
  STATUS_ACTION,
  StatusTag,
  TASK_PRIORITY,
  TASK_SOURCE,
  TASK_STATUS,
  useAction,
} from '../operations/common.jsx';
import { TaskFormDrawer } from './TaskFormDrawer.jsx';

const NOTE_LABEL = {
  blocked: 'What is blocking it?',
  cancelled: 'Why is it cancelled?',
  completed: 'Completion notes',
  open: 'Note',
  in_progress: 'Note',
};

/** One task: details, status moves (with the reason when blocked or cancelled), comments, history. */
export function TaskPage() {
  const { taskId } = useParams();
  const { school, base } = useSchool();
  const [editing, setEditing] = useState(false);
  const [moving, setMoving] = useState(/** @type {string|null} */ (null));
  const task = useQuery({
    queryKey: ['tasks', school.id, 'task', taskId],
    queryFn: () => api(`/schools/${school.id}/tasks/${taskId}`),
  });
  return (
    <QueryState query={task} loading={<Skeleton className="h-64" />}>
      {(t) => (
        <>
          <PageHeader
            title={t.title}
            breadcrumbs={
              <Breadcrumbs items={[{ label: 'Tasks', to: `${base}/tasks` }, { label: t.title }]} />
            }
            actions={
              t.can.edit ? (
                <Button variant="secondary" icon={Pencil} onClick={() => setEditing(true)}>
                  Edit
                </Button>
              ) : null
            }
          />
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="flex flex-col gap-4 lg:col-span-2">
              <Panel title="Details">
                <div className="flex flex-col gap-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusTag map={TASK_STATUS} value={t.status} />
                    <StatusTag map={TASK_PRIORITY} value={t.priority} />
                    {t.overdue ? <Tag tone="red">Overdue</Tag> : null}
                  </div>
                  {t.description ? <p className="whitespace-pre-wrap">{t.description}</p> : null}
                  <DescriptionList
                    items={[
                      { label: 'Owner', value: t.owner.name },
                      { label: 'Due', value: t.dueDate },
                      { label: 'Source', value: <SourceLink source={t.source} /> },
                      { label: 'Created by', value: t.createdBy.name },
                      t.blockedReason && t.status === 'blocked'
                        ? { label: 'Blocked by', value: t.blockedReason }
                        : null,
                      t.completionNotes ? { label: 'Completion notes', value: t.completionNotes } : null,
                      t.cancelledReason ? { label: 'Cancelled because', value: t.cancelledReason } : null,
                    ].filter(Boolean)}
                  />
                  {t.can.nextStatuses.length ? (
                    <div className="flex flex-wrap gap-2">
                      {t.can.nextStatuses.map((s) => (
                        <Button
                          key={s}
                          variant={s === 'completed' ? 'primary' : 'secondary'}
                          onClick={() => setMoving(s)}
                        >
                          {STATUS_ACTION[s]}
                        </Button>
                      ))}
                    </div>
                  ) : null}
                </div>
              </Panel>
              <Comments task={t} />
            </div>
            <div className="flex flex-col gap-4">
              <Attachments task={t} />
              <History taskId={t.id} />
            </div>
          </div>
          <TaskFormDrawer open={editing} onClose={() => setEditing(false)} task={t} />
          <StatusDialog task={t} status={moving} onClose={() => setMoving(null)} />
        </>
      )}
    </QueryState>
  );
}

function SourceLink({ source }) {
  const { base } = useSchool();
  if (source.kind === 'incident' && source.refId)
    return (
      <Link className="text-navy-800 underline" to={`${base}/incidents/${source.refId}`}>
        {TASK_SOURCE.incident}
      </Link>
    );
  if (source.kind === 'activity_insight')
    return (
      <Link className="text-navy-800 underline" to={`${base}/analytics`}>
        {TASK_SOURCE.activity_insight}
      </Link>
    );
  return TASK_SOURCE[source.kind] ?? humanize(source.kind);
}

function useRefreshTask(taskId) {
  const { school } = useSchool();
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ['tasks', school.id] }).then(() => taskId);
}

function StatusDialog({ task, status, onClose }) {
  const { school } = useSchool();
  const [note, setNote] = useState('');
  const refresh = useRefreshTask(task.id);
  const { run, busy, errors, error } = useAction();
  const confirm = async () => {
    const out = await run(
      taskStatusSchema,
      { status, note },
      (body) => api(`/schools/${school.id}/tasks/${task.id}/status`, { method: 'POST', body }),
      `Task: ${status ? TASK_STATUS[status].label.toLowerCase() : ''}`,
    );
    if (!out) return;
    await refresh();
    setNote('');
    onClose();
  };
  return (
    <ConfirmDialog
      open={Boolean(status)}
      onOpenChange={(o) => (o ? null : onClose())}
      title={status ? `${STATUS_ACTION[status]}?` : ''}
      confirmLabel={status ? STATUS_ACTION[status] : 'Confirm'}
      tone={status === 'cancelled' ? 'danger' : 'primary'}
      loading={busy}
      error={errors.note ? null : error}
      onConfirm={confirm}
    >
      <FormField
        label={status ? NOTE_LABEL[status] : 'Note'}
        required={status === 'blocked' || status === 'cancelled'}
        error={errors.note}
      >
        <TextArea rows={3} value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} />
      </FormField>
    </ConfirmDialog>
  );
}

function Comments({ task }) {
  const { school } = useSchool();
  const qc = useQueryClient();
  const key = ['tasks', school.id, 'task', task.id, 'comments'];
  const comments = useQuery({
    queryKey: key,
    queryFn: () => api(`/schools/${school.id}/tasks/${task.id}/comments`),
  });
  const [body, setBody] = useState('');
  const { run, busy, errors, error } = useAction();
  const add = async () => {
    const out = await run(taskCommentSchema, { body }, (b) =>
      api(`/schools/${school.id}/tasks/${task.id}/comments`, { method: 'POST', body: b }),
    );
    if (!out) return;
    setBody('');
    await qc.invalidateQueries({ queryKey: ['tasks', school.id, 'task', task.id] });
  };
  return (
    <Panel title="Comments">
      <div className="flex flex-col gap-4">
        <QueryState query={comments} loading={<Skeleton className="h-16" />}>
          {(list) =>
            list.length ? (
              <ul className="flex flex-col gap-3">
                {list.map((c) => (
                  <li key={c.id} className="rounded-md border border-border p-3">
                    <p className="text-body-sm text-text-muted">
                      {c.author.name} · {formatDateTime(c.createdAt, school.timezone)}
                    </p>
                    <p className="whitespace-pre-wrap">{c.body}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-body-sm text-text-muted">No comments yet.</p>
            )
          }
        </QueryState>
        {task.can.comment ? (
          <div className="flex flex-col gap-2">
            {error && !errors.body ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
            <FormField label="Add a comment" error={errors.body}>
              <TextArea rows={3} value={body} maxLength={2000} onChange={(e) => setBody(e.target.value)} />
            </FormField>
            <div>
              <Button variant="secondary" loading={busy} onClick={add}>
                Post comment
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </Panel>
  );
}

function Attachments({ task }) {
  const { school } = useSchool();
  const refresh = useRefreshTask(task.id);
  const { run, error } = useAction();
  const attach = async (file) => {
    const out = await run(
      taskAttachmentSchema,
      { fileId: file.id },
      (body) => api(`/schools/${school.id}/tasks/${task.id}/attachments`, { method: 'POST', body }),
      'Attachment added',
    );
    if (out) await refresh();
  };
  return (
    <Panel title="Attachments">
      <div className="flex flex-col gap-3">
        {error ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
        {task.attachments.length ? (
          <FileList schoolId={school.id} files={task.attachments} />
        ) : (
          <p className="text-body-sm text-text-muted">No attachments.</p>
        )}
        {task.can.comment && task.can.changeStatus ? (
          <FileUploader
            schoolId={school.id}
            purpose="task_attachment"
            label="Attach a file"
            onUploaded={attach}
          />
        ) : null}
      </div>
    </Panel>
  );
}

const HISTORY_TEXT = {
  created: () => 'Created the task',
  status_changed: (h) =>
    `Moved from ${TASK_STATUS[h.from]?.label ?? h.from} to ${TASK_STATUS[h.to]?.label ?? h.to}`,
  updated: (h) =>
    `Changed ${FIELD_LABEL[h.field] ?? humanize(h.field ?? '')}${h.to && SHOW_VALUE.has(h.field) ? ` to ${h.to}` : ''}`,
  reassigned: (h) => `Reassigned to ${h.to ?? 'another person'}`,
  commented: () => 'Added a comment',
  attachment_added: (h) => `Attached ${h.to}`,
};
const SHOW_VALUE = new Set(['dueDate', 'priority', 'title']);
const FIELD_LABEL = {
  ownerId: 'the owner',
  dueDate: 'the due date',
  priority: 'the priority',
  title: 'the title',
  description: 'the details',
  departmentId: 'the department',
};

function History({ taskId }) {
  const { school } = useSchool();
  const history = useQuery({
    queryKey: ['tasks', school.id, 'task', taskId, 'history'],
    queryFn: () => api(`/schools/${school.id}/tasks/${taskId}/history`),
  });
  return (
    <Panel title="History">
      <QueryState query={history} loading={<Skeleton className="h-24" />}>
        {(list) => (
          <ol className="flex flex-col gap-2">
            {list.map((h) => (
              <li key={h.id} className="text-body-sm">
                <p>
                  <span className="font-medium">{h.actor.name}</span>{' '}
                  {(HISTORY_TEXT[h.action] ?? (() => humanize(h.action)))(h)}
                </p>
                {h.note ? <p className="text-text-muted">“{h.note}”</p> : null}
                <p className="text-text-subtle">{formatDateTime(h.at, school.timezone)}</p>
              </li>
            ))}
          </ol>
        )}
      </QueryState>
    </Panel>
  );
}
