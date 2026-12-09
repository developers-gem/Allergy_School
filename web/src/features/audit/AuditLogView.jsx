import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ClipboardList } from 'lucide-react';
import { api } from '../../lib/api.js';
import { formatDateTime, humanize, zoneName } from '../../lib/format.js';
import { useAuth } from '../../lib/auth.jsx';
import {
  Button,
  EmptyState,
  FormField,
  Panel,
  QueryState,
  Select,
  TextInput,
} from '../../components/ui/index.js';

const ENTITY_TYPES = [
  'Student',
  'StudentGuardian',
  'AllergyRecord',
  'AllergyChangeRequest',
  'EmergencyPlan',
  'EmergencyPlanVersion',
  'FileAsset',
  'SchoolMembership',
  'Invitation',
  'Role',
  'School',
  'Classroom',
  'StudentGroup',
  'Department',
  'User',
];
const ACTION_RE = /^[a-z][a-zA-Z_.]*$/;

/** Turn local YYYY-MM-DD dates into the ISO bounds the API expects (whole days, browser time). */
function bounds(from, to) {
  return {
    from: from ? new Date(`${from}T00:00:00`).toISOString() : undefined,
    to: to ? new Date(`${to}T23:59:59.999`).toISOString() : undefined,
  };
}

/**
 * Cursor-paginated audit trail. Entries carry field names only, never the values that changed.
 * @param {{ path: string, timeZone?: string, extraFilters?: Record<string, any>, queryKey: any[] }} props
 */
export function AuditLogView({ path, timeZone, extraFilters = {}, queryKey }) {
  const { user } = useAuth();
  const [draft, setDraft] = useState({ action: '', entityType: '', from: '', to: '' });
  const [filters, setFilters] = useState(draft);
  const [cursors, setCursors] = useState(/** @type {(string|null)[]} */ ([null]));
  const before = cursors[cursors.length - 1];
  const actionInvalid = draft.action !== '' && !ACTION_RE.test(draft.action);
  const query = {
    limit: 50,
    before: before ?? undefined,
    action: filters.action || undefined,
    entityType: filters.entityType || undefined,
    ...bounds(filters.from, filters.to),
    ...extraFilters,
  };
  const logs = useQuery({
    queryKey: [...queryKey, query],
    queryFn: () => api(path, { query, raw: true }),
    placeholderData: (prev) => prev,
  });
  const apply = (e) => {
    e.preventDefault();
    if (actionInvalid) return;
    setFilters(draft);
    setCursors([null]);
  };
  const set = (k) => (e) => setDraft((d) => ({ ...d, [k]: e.target.value }));

  return (
    <Panel padded={false}>
      <form onSubmit={apply} className="flex flex-wrap items-end gap-3 border-b border-border p-4">
        <FormField
          label="Action"
          hint="Exact, e.g. student.updated"
          error={actionInvalid ? 'Lowercase letters, dots and underscores only' : undefined}
          className="w-56"
        >
          <TextInput value={draft.action} onChange={set('action')} placeholder="student.updated" />
        </FormField>
        <FormField label="Record type" className="w-48">
          <Select value={draft.entityType} onChange={set('entityType')}>
            <option value="">All</option>
            {ENTITY_TYPES.map((t) => (
              <option key={t} value={t}>
                {humanize(t.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase())}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="From" className="w-40">
          <TextInput type="date" value={draft.from} onChange={set('from')} />
        </FormField>
        <FormField label="To" className="w-40">
          <TextInput type="date" value={draft.to} onChange={set('to')} />
        </FormField>
        <Button type="submit" variant="secondary">
          Apply filters
        </Button>
      </form>
      <QueryState
        query={logs}
        empty={(d) => d.data.length === 0}
        emptyState={
          <EmptyState
            icon={ClipboardList}
            title="No audit entries"
            description="Nothing matches these filters."
          />
        }
      >
        {(d) => (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-body-sm">
                <caption className="sr-only">Audit entries, newest first</caption>
                <thead className="bg-canvas text-label text-text-muted">
                  <tr>
                    <th scope="col" className="px-4 py-2 font-medium">
                      When ({zoneName(timeZone)})
                    </th>
                    <th scope="col" className="px-4 py-2 font-medium">
                      Action
                    </th>
                    <th scope="col" className="px-4 py-2 font-medium">
                      Record
                    </th>
                    <th scope="col" className="px-4 py-2 font-medium">
                      Fields changed
                    </th>
                    <th scope="col" className="px-4 py-2 font-medium">
                      Actor
                    </th>
                    <th scope="col" className="px-4 py-2 font-medium">
                      Request
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {d.data.map((e) => (
                    <tr key={e.id}>
                      <td className="px-4 py-2 font-mono whitespace-nowrap">
                        {formatDateTime(e.at, timeZone)}
                      </td>
                      <td className="px-4 py-2 font-mono">{e.action}</td>
                      <td className="px-4 py-2">
                        {e.entity?.type ?? '—'}
                        {e.entity?.id ? (
                          <span className="ml-1 font-mono text-text-subtle">
                            …{String(e.entity.id).slice(-6)}
                          </span>
                        ) : null}
                      </td>
                      <td className="px-4 py-2">{e.changes?.length ? e.changes.join(', ') : '—'}</td>
                      <td className="px-4 py-2">
                        {e.actorType === 'system' ? (
                          'System'
                        ) : e.actorId === user?.id ? (
                          'You'
                        ) : e.actorId ? (
                          <span className="font-mono">…{e.actorId.slice(-6)}</span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-4 py-2 font-mono text-text-subtle">
                        {e.requestId ? e.requestId.slice(0, 8) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <nav
              aria-label="Audit pages"
              className="flex items-center justify-between gap-3 border-t border-border px-4 py-3"
            >
              <span className="text-body-sm text-text-muted">
                Page {cursors.length} · {d.data.length} entries
              </span>
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={cursors.length === 1}
                  onClick={() => setCursors((c) => c.slice(0, -1))}
                >
                  Newer
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!d.meta.nextBefore}
                  onClick={() => setCursors((c) => [...c, d.meta.nextBefore])}
                >
                  Older
                </Button>
              </div>
            </nav>
          </>
        )}
      </QueryState>
    </Panel>
  );
}
