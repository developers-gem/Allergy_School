import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ClipboardList, Plus } from 'lucide-react';
import { TASK_PRIORITIES, TASK_STATUSES } from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Button,
  Checkbox,
  DataTable,
  EmptyState,
  FormField,
  PageHeader,
  Pagination,
  Panel,
  QueryState,
  SearchInput,
  Select,
  TableSkeleton,
  Tag,
} from '../../components/ui/index.js';
import { StatusTag, TASK_PRIORITY, TASK_STATUS } from '../operations/common.jsx';
import { TaskFormDrawer, useAssignees } from './TaskFormDrawer.jsx';
import { TaskAnalysisPanel } from './TaskAnalysisPanel.jsx';

const MAX_SELECTED = 20;

/** Operational tasks: everyone sees their own; managers see, assign and review all of them. */
export function TasksPage() {
  const { school, can, base } = useSchool();
  const manage = can('task.manage');
  const [status, setStatus] = useState('active');
  const [priority, setPriority] = useState('');
  const [owner, setOwner] = useState(manage ? '' : 'me');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState(/** @type {Map<string, any>} */ (new Map()));
  const assignees = useAssignees(school.id, manage);
  const query = {
    status: status || undefined,
    priority: priority || undefined,
    ownerId: owner || undefined,
    q: q.trim() || undefined,
    page,
    limit: 25,
  };
  const list = useQuery({
    queryKey: ['tasks', school.id, 'list', query],
    queryFn: () => api(`/schools/${school.id}/tasks`, { query, raw: true }),
    placeholderData: (prev) => prev,
  });
  const filter = (setter) => (e) => {
    setter(e.target.value);
    setPage(1);
  };
  const toggle = (row, on) =>
    setSelected((prev) => {
      const next = new Map(prev);
      if (on) next.set(row.id, row);
      else next.delete(row.id);
      return next;
    });

  return (
    <>
      <PageHeader
        title="Tasks"
        description={
          manage
            ? 'Follow-up work for the school team: who owns it, by when, and what is in the way.'
            : 'Work assigned to you. Update the status as you go so the team can see progress.'
        }
        actions={
          manage ? (
            <Button icon={Plus} onClick={() => setCreating(true)}>
              New task
            </Button>
          ) : null
        }
      />
      <div className="flex flex-col gap-4">
        <Panel padded={false}>
          <div className="flex flex-wrap items-end gap-3 border-b border-border px-4 py-3">
            <FormField label="Status">
              <Select value={status} onChange={filter(setStatus)}>
                <option value="active">Open, in progress or blocked</option>
                <option value="overdue">Overdue</option>
                <option value="">All</option>
                {TASK_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {TASK_STATUS[s].label}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField label="Priority">
              <Select value={priority} onChange={filter(setPriority)}>
                <option value="">Any</option>
                {TASK_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {TASK_PRIORITY[p].label}
                  </option>
                ))}
              </Select>
            </FormField>
            {manage ? (
              <FormField label="Owner">
                <Select value={owner} onChange={filter(setOwner)}>
                  <option value="">Anyone</option>
                  <option value="me">Me</option>
                  {(assignees.data ?? []).map((m) => (
                    <option key={m.userId} value={m.userId}>
                      {m.name}
                    </option>
                  ))}
                </Select>
              </FormField>
            ) : null}
            <SearchInput label="Search task titles" value={q} onChange={filter(setQ)} />
          </div>
          <QueryState
            query={list}
            loading={<TableSkeleton label="Loading tasks" />}
            empty={(d) => d.data.length === 0}
            emptyState={<EmptyState icon={ClipboardList} title="No tasks here" />}
          >
            {(d) => (
              <>
                <DataTable
                  caption="Tasks"
                  rows={d.data}
                  columns={[
                    ...(manage
                      ? [
                          {
                            key: 'select',
                            header: <span className="sr-only">Select for AI review</span>,
                            render: (r) => (
                              <Checkbox
                                label={<span className="sr-only">Select {r.title}</span>}
                                checked={selected.has(r.id)}
                                disabled={!selected.has(r.id) && selected.size >= MAX_SELECTED}
                                onCheckedChange={(v) => toggle(r, v)}
                              />
                            ),
                          },
                        ]
                      : []),
                    {
                      key: 'title',
                      header: 'Task',
                      render: (r) => (
                        <Link className="font-medium text-navy-800 underline" to={`${base}/tasks/${r.id}`}>
                          {r.title}
                        </Link>
                      ),
                    },
                    { key: 'owner', header: 'Owner', render: (r) => r.owner.name },
                    {
                      key: 'priority',
                      header: 'Priority',
                      render: (r) => <StatusTag map={TASK_PRIORITY} value={r.priority} />,
                    },
                    {
                      key: 'due',
                      header: 'Due',
                      render: (r) => (
                        <span className="flex flex-wrap items-center gap-1">
                          {r.dueDate}
                          {r.overdue ? <Tag tone="red">Overdue</Tag> : null}
                        </span>
                      ),
                    },
                    {
                      key: 'status',
                      header: 'Status',
                      render: (r) => <StatusTag map={TASK_STATUS} value={r.status} />,
                    },
                  ]}
                />
                <Pagination meta={d.meta} onPage={setPage} noun="tasks" />
              </>
            )}
          </QueryState>
        </Panel>
        {manage ? (
          <TaskAnalysisPanel selected={[...selected.values()]} onClear={() => setSelected(new Map())} />
        ) : null}
      </div>
      {manage ? <TaskFormDrawer open={creating} onClose={() => setCreating(false)} /> : null}
    </>
  );
}
