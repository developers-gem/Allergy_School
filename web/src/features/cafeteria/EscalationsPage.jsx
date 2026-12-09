import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Stethoscope } from 'lucide-react';
import { escalationResolveSchema } from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { formatDateTime, humanize } from '../../lib/format.js';
import { serverFieldErrors, validate } from '../../lib/forms.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Button,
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
  TableSkeleton,
  Tag,
  TextArea,
  useToast,
} from '../../components/ui/index.js';
import { cafKeys, useRefreshCafeteria } from './hooks.js';
import { MATCH_KIND_LABEL } from './labels.jsx';

const STATUS_TONE = { open: 'red', acknowledged: 'amber', resolved: 'teal' };

/** Nurse queue of cafeteria reviews escalated for a clinical decision. Oldest first. */
export function EscalationsPage() {
  const { school } = useSchool();
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(/** @type {any} */ (null));
  const query = { status: status || undefined, page, limit: 25 };
  const list = useQuery({
    queryKey: cafKeys.escalations(school.id, query),
    queryFn: () => api(`/schools/${school.id}/cafeteria/escalations`, { query, raw: true }),
    placeholderData: (prev) => prev,
  });
  return (
    <>
      <PageHeader
        title="Cafeteria escalations"
        description="Food reviews the cafeteria sent to you. Their decision stays on record; your resolution is added to it."
      />
      <Panel padded={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-border px-4 py-3">
          <FormField label="Status">
            <Select
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
            >
              <option value="">Open and acknowledged</option>
              <option value="open">Open</option>
              <option value="acknowledged">Acknowledged</option>
              <option value="resolved">Resolved</option>
            </Select>
          </FormField>
        </div>
        <QueryState
          query={list}
          loading={<TableSkeleton label="Loading escalations" />}
          empty={(d) => d.data.length === 0}
          emptyState={<EmptyState icon={Stethoscope} title="No escalations" />}
        >
          {(d) => (
            <>
              <DataTable
                caption="Cafeteria escalations"
                rows={d.data}
                rowLabel={(e) => `Open escalation ${e.reference}`}
                onRowClick={(e) => setOpen(e)}
                columns={[
                  {
                    key: 'ref',
                    header: 'Reference',
                    render: (e) => <span className="font-mono">{e.reference}</span>,
                  },
                  { key: 'product', header: 'Product', render: (e) => e.snapshot.productName || '—' },
                  {
                    key: 'students',
                    header: 'Students',
                    render: (e) =>
                      e.matches.length
                        ? [...new Set(e.matches.map((m) => m.displayName))].join(', ')
                        : 'None matched',
                  },
                  {
                    key: 'opened',
                    header: 'Escalated',
                    render: (e) => formatDateTime(e.escalation.openedAt, school.timezone),
                  },
                  {
                    key: 'status',
                    header: 'Status',
                    render: (e) => (
                      <Tag tone={STATUS_TONE[e.escalation.status]}>{humanize(e.escalation.status)}</Tag>
                    ),
                  },
                ]}
              />
              <Pagination meta={d.meta} onPage={setPage} noun="escalations" />
            </>
          )}
        </QueryState>
      </Panel>
      {open ? <EscalationDrawer item={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

function EscalationDrawer({ item, onClose }) {
  const { school, base } = useSchool();
  const toast = useToast();
  const refresh = useRefreshCafeteria(school.id);
  const [e, setE] = useState(item);
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState(/** @type {Record<string,string>} */ ({}));
  const [error, setError] = useState(/** @type {any} */ (null));
  const [busy, setBusy] = useState(/** @type {string|null} */ (null));

  const act = async (action) => {
    let body;
    if (action === 'resolve') {
      const v = validate(escalationResolveSchema, { resolutionNotes: notes });
      setErrors(v.errors ?? {});
      if (!v.ok) return;
      body = v.data;
    }
    setBusy(action);
    setError(null);
    try {
      const updated = await api(`/schools/${school.id}/cafeteria/escalations/${e.id}/${action}`, {
        method: 'POST',
        body,
      });
      await refresh();
      if (action === 'resolve') {
        toast(`Escalation ${e.reference} resolved`);
        onClose();
      } else {
        setE({ ...e, ...updated });
        toast('Escalation acknowledged');
        setBusy(null);
      }
    } catch (err) {
      setErrors(serverFieldErrors(err));
      setError(err);
      setBusy(null);
    }
  };

  return (
    <Drawer open onOpenChange={(o) => !o && onClose()} title={`Escalation ${e.reference}`} width="lg">
      <div className="flex flex-col gap-5">
        {error ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
        <div className="flex flex-wrap items-center gap-2">
          <Tag tone={STATUS_TONE[e.escalation.status]}>{humanize(e.escalation.status)}</Tag>
          <span className="text-body-sm text-text-muted">
            Escalated {formatDateTime(e.escalation.openedAt, school.timezone)}
          </span>
          <Link className="text-body-sm underline" to={`${base}/cafeteria/reviews/${e.reviewId}`}>
            Open the full review
          </Link>
        </div>
        {e.notes ? (
          <blockquote className="border-l-4 border-border-strong pl-3 whitespace-pre-wrap">
            {e.notes}
          </blockquote>
        ) : null}
        <section>
          <h3 className="mb-2 font-semibold">Confirmed label</h3>
          <dl className="flex flex-col gap-2 text-body-sm">
            <div>
              <dt className="font-medium text-text-muted">Product</dt>
              <dd>{e.snapshot.productName || '—'}</dd>
            </div>
            <div>
              <dt className="font-medium text-text-muted">Ingredients</dt>
              <dd className="whitespace-pre-wrap">{e.snapshot.ingredientsText || '—'}</dd>
            </div>
            <div>
              <dt className="font-medium text-text-muted">Allergen statement</dt>
              <dd className="whitespace-pre-wrap">{e.snapshot.allergenStatement || '—'}</dd>
            </div>
            <div>
              <dt className="font-medium text-text-muted">Label legible</dt>
              <dd>{e.snapshot.readable ? 'Yes' : 'No'}</dd>
            </div>
          </dl>
        </section>
        <section>
          <h3 className="mb-2 font-semibold">Matches</h3>
          {e.matches.length ? (
            <ul className="flex flex-col gap-2">
              {e.matches.map((m) => (
                <li
                  key={`${m.studentId}-${m.allergen}`}
                  className="rounded-md border border-border p-3 text-body-sm"
                >
                  <p className="font-semibold">
                    {m.displayName}
                    {m.classroom ? (
                      <span className="font-normal text-text-muted"> · {m.classroom}</span>
                    ) : null}
                  </p>
                  <p>
                    {m.allergen}: {MATCH_KIND_LABEL[m.kind]} (“{m.term}”)
                  </p>
                  <p className="text-text-muted">{m.evidenceText}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-body-sm text-text-muted">No verified allergy matched the confirmed text.</p>
          )}
        </section>
        {e.escalation.status === 'resolved' ? (
          <InlineAlert tone="success" title="Resolved">
            {e.escalation.resolutionNotes}
          </InlineAlert>
        ) : (
          <>
            <FormField
              label="Resolution"
              required
              hint="What you decided and told the cafeteria."
              error={errors.resolutionNotes}
            >
              <TextArea value={notes} maxLength={1000} onChange={(ev) => setNotes(ev.target.value)} />
            </FormField>
            <div className="flex flex-wrap gap-2">
              <Button loading={busy === 'resolve'} disabled={Boolean(busy)} onClick={() => act('resolve')}>
                Resolve
              </Button>
              {e.escalation.status === 'open' ? (
                <Button
                  variant="secondary"
                  loading={busy === 'acknowledge'}
                  disabled={Boolean(busy)}
                  onClick={() => act('acknowledge')}
                >
                  Acknowledge
                </Button>
              ) : null}
            </div>
          </>
        )}
      </div>
    </Drawer>
  );
}
