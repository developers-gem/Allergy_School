import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Inbox } from 'lucide-react';
import { CHANGE_REQUEST_STATUSES, changeRequestDecisionSchema } from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { formatDateTime, humanize, personName } from '../../lib/format.js';
import { serverFieldErrors, validate } from '../../lib/forms.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Button,
  Checkbox,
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
  TextArea,
  useToast,
} from '../../components/ui/index.js';
import { AllergyFields, allergyValues } from './AllergyForm.jsx';
import { FileList } from './FileUploader.jsx';
import { keys, useRefreshClinical } from './hooks.js';
import { ClinicalChip, RecordedSeverity } from './labels.jsx';

const KIND_LABEL = { add: 'Add allergy', update: 'Change allergy', remove: 'Remove allergy' };

/** Nurse queue of family-submitted allergy updates. Nothing changes until a nurse applies one. */
export function ReviewQueuePage() {
  const { school } = useSchool();
  const [status, setStatus] = useState('submitted');
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState(/** @type {string|null} */ (null));
  const query = { status: status || undefined, page, limit: 25 };
  const list = useQuery({
    queryKey: [...keys.queue(school.id), query],
    queryFn: () => api(`/schools/${school.id}/change-requests`, { query, raw: true }),
    placeholderData: (prev) => prev,
  });
  return (
    <>
      <PageHeader
        title="Family updates"
        description="Allergy changes sent by families. Check each against a source before applying it to the record."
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
              <option value="">All</option>
              {CHANGE_REQUEST_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {humanize(s)}
                </option>
              ))}
            </Select>
          </FormField>
        </div>
        <QueryState
          query={list}
          loading={<TableSkeleton label="Loading family updates" />}
          empty={(d) => d.data.length === 0}
          emptyState={
            <EmptyState
              icon={Inbox}
              title={status === 'submitted' ? 'Nothing waiting for review' : 'No updates'}
            />
          }
        >
          {(d) => (
            <>
              <DataTable
                caption="Family updates"
                rows={d.data}
                rowLabel={(r) => `Open update for ${personName(r.student)}`}
                onRowClick={(r) => setOpenId(r.id)}
                columns={[
                  {
                    key: 'student',
                    header: 'Student',
                    render: (r) => (r.student ? personName(r.student) : 'Archived student'),
                  },
                  {
                    key: 'kind',
                    header: 'Request',
                    render: (r) => `${KIND_LABEL[r.kind]}: ${r.allergenLabel ?? '—'}`,
                  },
                  {
                    key: 'from',
                    header: 'From',
                    render: (r) => personName(r.submittedBy) || r.submittedBy?.email || '—',
                  },
                  { key: 'at', header: 'Sent', render: (r) => formatDateTime(r.createdAt, school.timezone) },
                  { key: 'status', header: 'Status', render: (r) => <ClinicalChip status={r.status} /> },
                ]}
              />
              <Pagination meta={d.meta} onPage={setPage} noun="updates" />
            </>
          )}
        </QueryState>
      </Panel>
      {openId ? <RequestDrawer id={openId} onClose={() => setOpenId(null)} /> : null}
    </>
  );
}

function Values({ v }) {
  if (!v) return <p className="text-body-sm text-text-muted">—</p>;
  return (
    <dl className="flex flex-col gap-2 text-body-sm">
      <div>
        <dt className="font-medium text-text-muted">Allergen</dt>
        <dd>
          {v.allergenLabel} ({humanize(v.category)})
        </dd>
      </div>
      <div>
        <dt className="font-medium text-text-muted">Severity</dt>
        <dd>
          <RecordedSeverity severity={v.recordedSeverity} />
        </dd>
      </div>
      <div>
        <dt className="font-medium text-text-muted">Symptoms</dt>
        <dd className="whitespace-pre-wrap">{v.documentedSymptoms || '—'}</dd>
      </div>
      <div>
        <dt className="font-medium text-text-muted">Avoidance</dt>
        <dd className="whitespace-pre-wrap">{v.avoidanceInstructions || '—'}</dd>
      </div>
      {v.exposureNotes ? (
        <div>
          <dt className="font-medium text-text-muted">Notes</dt>
          <dd className="whitespace-pre-wrap">{v.exposureNotes}</dd>
        </div>
      ) : null}
    </dl>
  );
}

function RequestDrawer({ id, onClose }) {
  const { school, base } = useSchool();
  const toast = useToast();
  const req = useQuery({
    queryKey: [...keys.queue(school.id), 'one', id],
    queryFn: () => api(`/schools/${school.id}/change-requests/${id}`),
  });
  const refresh = useRefreshClinical(school.id, req.data?.studentId ?? '');
  const [final, setFinal] = useState(/** @type {any} */ (null));
  const [verify, setVerify] = useState(false);
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState(/** @type {Record<string,string>} */ ({}));
  const [error, setError] = useState(/** @type {any} */ (null));
  const [busy, setBusy] = useState(/** @type {string|null} */ (null));

  const decide = async (action) => {
    const r = req.data;
    const body = {
      action,
      reviewerNotes: notes,
      verify: action === 'apply' ? verify : false,
      ...(action === 'apply' && r.kind !== 'remove' && final ? { final } : {}),
    };
    const v = validate(changeRequestDecisionSchema, body);
    setErrors(v.errors ?? {});
    if (!v.ok) return;
    setBusy(action);
    setError(null);
    try {
      await api(`/schools/${school.id}/change-requests/${id}/decision`, { method: 'POST', body: v.data });
      await refresh();
      toast(action === 'apply' ? 'Update applied to the record' : 'Update declined; the family will be told');
      onClose();
    } catch (e) {
      setErrors(serverFieldErrors(e));
      setError(e);
      setBusy(null);
    }
  };

  return (
    <Drawer open onOpenChange={(o) => !o && onClose()} title="Family update" width="lg">
      <QueryState query={req} loading={<TableSkeleton rows={4} />}>
        {(r) => {
          const editable = r.status === 'submitted' && r.kind !== 'remove';
          const current = final ?? (r.proposed ? allergyValues(r.proposed, { withSource: false }) : null);
          return (
            <div className="flex flex-col gap-5">
              {error ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-semibold">
                  {KIND_LABEL[r.kind]} for{' '}
                  {r.student ? (
                    <Link className="underline" to={`${base}/students/${r.student.id}/allergies`}>
                      {personName(r.student)}
                    </Link>
                  ) : (
                    'an archived student'
                  )}
                </span>
                <ClinicalChip status={r.status} />
              </div>
              <p className="text-body-sm text-text-muted">
                From {personName(r.submittedBy) || r.submittedBy?.email} ·{' '}
                {formatDateTime(r.createdAt, school.timezone)}
              </p>
              {r.message ? (
                <blockquote className="border-l-4 border-border-strong pl-3 whitespace-pre-wrap">
                  {r.message}
                </blockquote>
              ) : null}
              {r.documentIds.length ? (
                <FileList
                  schoolId={school.id}
                  files={r.documentIds.map((d) => ({ id: d, filename: 'Family document' }))}
                />
              ) : null}
              <div className="grid gap-4 md:grid-cols-2">
                <section className="rounded-md border border-border p-3">
                  <h3 className="mb-2 font-semibold">Current record</h3>
                  {r.currentRecord ? (
                    <>
                      <ClinicalChip status={r.currentRecord.verificationStatus} />
                      <div className="mt-2">
                        <Values v={r.currentRecord} />
                      </div>
                    </>
                  ) : (
                    <p className="text-body-sm text-text-muted">
                      {r.kind === 'add' ? 'New allergy' : 'Not found'}
                    </p>
                  )}
                </section>
                <section className="rounded-md border border-border p-3">
                  <h3 className="mb-2 font-semibold">Family proposed</h3>
                  {r.kind === 'remove' ? <p>Remove this allergy.</p> : <Values v={r.proposed} />}
                </section>
              </div>
              {r.status !== 'submitted' ? (
                <InlineAlert tone="info">
                  {humanize(r.status)} {r.decidedAt ? formatDateTime(r.decidedAt, school.timezone) : ''}
                  {r.reviewerNotes ? `: ${r.reviewerNotes}` : ''}
                </InlineAlert>
              ) : (
                <>
                  {editable ? (
                    <fieldset className="flex flex-col gap-3 rounded-md border border-border p-3">
                      <legend className="px-1 font-semibold">What will be saved</legend>
                      <p className="text-body-sm text-text-muted">
                        Correct anything that does not match the source.
                      </p>
                      <AllergyFields
                        value={current}
                        onChange={setFinal}
                        errors={prefix(errors, 'final.')}
                        showSource={false}
                      />
                    </fieldset>
                  ) : null}
                  <Checkbox
                    label="Mark verified when applying"
                    description="Only if you checked the details against a physician form or other source."
                    checked={verify}
                    onCheckedChange={(v) => setVerify(v === true)}
                  />
                  <FormField
                    label="Note to the family"
                    hint="Required when declining. The family sees this note."
                    error={errors.reviewerNotes}
                  >
                    <TextArea value={notes} maxLength={1000} onChange={(e) => setNotes(e.target.value)} />
                  </FormField>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      loading={busy === 'apply'}
                      disabled={Boolean(busy)}
                      onClick={() => decide('apply')}
                    >
                      Apply to record
                    </Button>
                    <Button
                      variant="secondary"
                      loading={busy === 'decline'}
                      disabled={Boolean(busy)}
                      onClick={() => decide('decline')}
                    >
                      Decline
                    </Button>
                  </div>
                </>
              )}
            </div>
          );
        }}
      </QueryState>
    </Drawer>
  );
}

const prefix = (errs, p) =>
  Object.fromEntries(
    Object.entries(errs)
      .filter(([k]) => k.startsWith(p))
      .map(([k, v]) => [k.slice(p.length), v]),
  );
