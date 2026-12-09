import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BellOff } from 'lucide-react';
import { api } from '../../lib/api.js';
import { formatDateTime } from '../../lib/format.js';
import { liveKeys } from '../../lib/realtime.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Button,
  Checkbox,
  EmptyState,
  InlineAlert,
  PageHeader,
  Pagination,
  Panel,
  QueryState,
  Select,
  FormField,
  TableSkeleton,
  Tag,
  useToast,
} from '../../components/ui/index.js';

/**
 * In-app notifications. They say only that something happened and where to look ("A family asked
 * about a plan"); details are behind the link, which re-checks access.
 */
export function NotificationsPage() {
  const { school } = useSchool();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(1);
  const [error, setError] = useState(/** @type {any} */ (null));
  const query = { unread: filter || undefined, page, limit: 20 };
  const list = useQuery({
    queryKey: [...liveKeys.notifications(school.id), 'list', query],
    queryFn: () => api(`/schools/${school.id}/notifications`, { query, raw: true }),
    placeholderData: (prev) => prev,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: liveKeys.notifications(school.id) });

  const open = async (n) => {
    setError(null);
    try {
      if (!n.readAt) await api(`/schools/${school.id}/notifications/${n.id}/read`, { method: 'POST' });
      await refresh();
      if (n.link) navigate(n.link);
    } catch (e) {
      setError(e);
    }
  };
  const readAll = async () => {
    setError(null);
    try {
      const r = await api(`/schools/${school.id}/notifications/read-all`, { method: 'POST' });
      await refresh();
      toast(r.updated ? `${r.updated} marked as read` : 'Nothing unread');
    } catch (e) {
      setError(e);
    }
  };

  return (
    <>
      <PageHeader
        title="Notifications"
        description="Updates for you in this school. Open one to see the details."
        actions={
          <Button variant="secondary" onClick={readAll} disabled={!list.data?.meta?.unread}>
            Mark all as read
          </Button>
        }
      />
      {error ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
      <Panel padded={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-border px-4 py-3">
          <FormField label="Show">
            <Select
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All notifications</option>
              <option value="true">Unread only</option>
            </Select>
          </FormField>
          {list.data?.meta ? (
            <p className="pb-2 text-body-sm text-text-muted">{list.data.meta.unread} unread</p>
          ) : null}
        </div>
        <QueryState
          query={list}
          loading={<TableSkeleton label="Loading notifications" />}
          empty={(d) => d.data.length === 0}
          emptyState={
            <EmptyState icon={BellOff} title="No notifications" description="You are all caught up." />
          }
        >
          {(d) => (
            <>
              <ul className="divide-y divide-border">
                {d.data.map((n) => (
                  <li key={n.id}>
                    <button
                      type="button"
                      onClick={() => open(n)}
                      className="flex w-full items-start gap-3 px-5 py-4 text-left hover:bg-canvas focus-visible:bg-canvas"
                    >
                      <span
                        aria-hidden="true"
                        className={`mt-2 size-2 shrink-0 rounded-full ${n.readAt ? 'bg-transparent' : 'bg-navy-800'}`}
                      />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className={n.readAt ? '' : 'font-semibold'}>{n.title}</span>
                        <span className="text-body-sm text-text-muted">{n.body}</span>
                        <span className="text-body-sm text-text-subtle">
                          {formatDateTime(n.createdAt, school.timezone)}
                        </span>
                      </span>
                      {n.readAt ? null : <Tag tone="navy">Unread</Tag>}
                    </button>
                  </li>
                ))}
              </ul>
              <Pagination meta={d.meta} onPage={setPage} noun="notifications" />
            </>
          )}
        </QueryState>
      </Panel>
      <PreferencesPanel />
    </>
  );
}

function PreferencesPanel() {
  const { school } = useSchool();
  const toast = useToast();
  const prefs = useQuery({
    queryKey: ['notification-preferences', school.id],
    queryFn: () => api(`/schools/${school.id}/notification-preferences`),
  });
  const qc = useQueryClient();
  const [error, setError] = useState(/** @type {any} */ (null));
  const [saving, setSaving] = useState(/** @type {string|null} */ (null));

  const toggle = async (type, channel, value) => {
    setSaving(`${type}:${channel}`);
    setError(null);
    try {
      const next = await api(`/schools/${school.id}/notification-preferences`, {
        method: 'PUT',
        body: { [channel]: { [type]: value } },
      });
      qc.setQueryData(['notification-preferences', school.id], next);
      toast('Preference saved');
    } catch (e) {
      setError(e);
    } finally {
      setSaving(null);
    }
  };

  return (
    <Panel title="How you are notified" padded={false}>
      <p className="border-b border-border px-5 py-3 text-body-sm text-text-muted">
        Emails contain the same short text as the notification and a link; never a child’s details.
      </p>
      {error ? (
        <div className="px-5 pt-3">
          <InlineAlert tone="danger">{error.message}</InlineAlert>
        </div>
      ) : null}
      <QueryState query={prefs} loading={<TableSkeleton rows={4} label="Loading preferences" />}>
        {(d) => (
          <ul className="divide-y divide-border">
            {d.types.map((t) => (
              <li key={t.type} className="flex flex-wrap items-center gap-4 px-5 py-3">
                <span className="min-w-48 flex-1 font-medium">{t.title}</span>
                <Checkbox
                  label={
                    <>
                      In the app<span className="sr-only">: {t.title}</span>
                    </>
                  }
                  checked={t.inApp}
                  disabled={saving !== null}
                  onCheckedChange={(v) => toggle(t.type, 'inApp', v === true)}
                />
                <Checkbox
                  label={
                    <>
                      By email<span className="sr-only">: {t.title}</span>
                    </>
                  }
                  checked={t.email}
                  disabled={saving !== null}
                  onCheckedChange={(v) => toggle(t.type, 'email', v === true)}
                />
              </li>
            ))}
          </ul>
        )}
      </QueryState>
    </Panel>
  );
}
