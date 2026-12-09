import { useState } from 'react';
import { History, Pencil, Plus, ShieldCheck, ShieldX, Trash2, TriangleAlert } from 'lucide-react';
import { allergyRecordInputSchema, allergyVerificationSchema } from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { formatDateTime, humanize } from '../../lib/format.js';
import { serverFieldErrors, validate } from '../../lib/forms.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Button,
  ConfirmDialog,
  Drawer,
  EmptyState,
  FormField,
  InlineAlert,
  Panel,
  QueryState,
  TextArea,
  useToast,
} from '../../components/ui/index.js';
import { AllergyFields, allergyValues, emptyAllergy } from './AllergyForm.jsx';
import { FileList, FileUploader } from './FileUploader.jsx';
import { useAllergies, useRefreshClinical, useStudentFiles } from './hooks.js';
import { ClinicalChip, RecordedSeverity } from './labels.jsx';
import { fieldLabel } from './Timeline.jsx';

/** Allergy records. Clinical staff see every record and can edit; others see verified records only. */
export function AllergiesTab({ student }) {
  const { school, can } = useSchool();
  const allergies = useAllergies(school.id, student.id);
  const canWrite = can('allergy.write');
  const canVerify = can('allergy.verify');
  const [editing, setEditing] = useState(/** @type {any} */ (null));
  const [verifying, setVerifying] = useState(/** @type {any} */ (null));
  const [removing, setRemoving] = useState(/** @type {any} */ (null));
  const [historyOf, setHistoryOf] = useState(/** @type {any} */ (null));
  const refresh = useRefreshClinical(school.id, student.id);
  const toast = useToast();
  const [removeError, setRemoveError] = useState(null);
  const [busy, setBusy] = useState(false);

  const remove = async () => {
    setBusy(true);
    setRemoveError(null);
    try {
      await api(`/schools/${school.id}/students/${student.id}/allergies/${removing.id}`, {
        method: 'DELETE',
      });
      await refresh();
      setRemoving(null);
      toast('Allergy removed');
    } catch (e) {
      setRemoveError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel
      title="Allergies"
      padded={false}
      actions={
        canWrite ? (
          <Button size="sm" icon={Plus} onClick={() => setEditing({})}>
            Add allergy
          </Button>
        ) : null
      }
    >
      {!canWrite ? (
        <p className="border-b border-border px-5 py-3 text-body-sm text-text-muted">
          Showing allergies the school nurse has verified. Ask the nurse about anything that looks wrong.
        </p>
      ) : null}
      <QueryState
        query={allergies}
        empty={(d) => d.length === 0}
        emptyState={
          <EmptyState
            icon={TriangleAlert}
            title={canWrite ? 'No allergies recorded' : 'No verified allergies'}
            description={
              canWrite
                ? 'Add allergies from a physician form or a family report, then verify them.'
                : 'This does not mean the student has no allergies. Check with the school nurse.'
            }
          />
        }
      >
        {(rows) => (
          <ul className="divide-y divide-border">
            {rows.map((r) => (
              <li key={r.id} className="flex flex-col gap-3 px-5 py-4">
                <div className="flex flex-wrap items-start gap-3">
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <h3 className="text-h3 font-semibold">{r.allergenLabel}</h3>
                    <span className="text-body-sm text-text-muted">
                      {humanize(r.category)}
                      {r.source ? ` · Source: ${humanize(r.source)}` : ''}
                    </span>
                  </div>
                  <ClinicalChip status={r.verificationStatus} />
                </div>
                <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-3">
                  <div>
                    <dt className="text-label font-medium text-text-muted">Severity</dt>
                    <dd>
                      <RecordedSeverity severity={r.recordedSeverity} />
                    </dd>
                  </div>
                  <div>
                    <dt className="text-label font-medium text-text-muted">Documented symptoms</dt>
                    <dd className="whitespace-pre-wrap">{r.documentedSymptoms || '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-label font-medium text-text-muted">How to avoid exposure</dt>
                    <dd className="whitespace-pre-wrap">{r.avoidanceInstructions || '—'}</dd>
                  </div>
                  {'exposureNotes' in r ? (
                    <div className="sm:col-span-3">
                      <dt className="text-label font-medium text-text-muted">Exposure notes (nurse only)</dt>
                      <dd className="whitespace-pre-wrap">{r.exposureNotes || '—'}</dd>
                    </div>
                  ) : null}
                </dl>
                {r.reviewNote ? (
                  <p className="text-body-sm text-text-muted">Review note: {r.reviewNote}</p>
                ) : null}
                {r.sourceDocumentIds?.length ? (
                  <FileList
                    schoolId={school.id}
                    files={r.sourceDocumentIds.map((id) => ({ id, filename: 'Source document' }))}
                  />
                ) : null}
                {canWrite || canVerify ? (
                  <div className="flex flex-wrap gap-2">
                    {canVerify && r.verificationStatus !== 'verified' ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        icon={ShieldCheck}
                        onClick={() => setVerifying({ record: r, decision: 'verified' })}
                      >
                        Verify <span className="sr-only">{r.allergenLabel}</span>
                      </Button>
                    ) : null}
                    {canVerify && r.verificationStatus !== 'rejected' ? (
                      <Button
                        size="sm"
                        variant="tertiary"
                        icon={ShieldX}
                        onClick={() => setVerifying({ record: r, decision: 'rejected' })}
                      >
                        Reject <span className="sr-only">{r.allergenLabel}</span>
                      </Button>
                    ) : null}
                    {canWrite ? (
                      <Button size="sm" variant="tertiary" icon={Pencil} onClick={() => setEditing(r)}>
                        Edit <span className="sr-only">{r.allergenLabel}</span>
                      </Button>
                    ) : null}
                    {r.history?.length ? (
                      <Button size="sm" variant="tertiary" icon={History} onClick={() => setHistoryOf(r)}>
                        Changes ({r.history.length}) <span className="sr-only">for {r.allergenLabel}</span>
                      </Button>
                    ) : null}
                    {canWrite ? (
                      <Button size="sm" variant="tertiary" icon={Trash2} onClick={() => setRemoving(r)}>
                        Remove <span className="sr-only">{r.allergenLabel}</span>
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </QueryState>
      {editing ? (
        <AllergyDrawer
          student={student}
          record={editing.id ? editing : null}
          onClose={() => setEditing(null)}
          onSaved={async (msg) => {
            await refresh();
            setEditing(null);
            toast(msg);
          }}
        />
      ) : null}
      {verifying ? (
        <VerifyDialog
          student={student}
          {...verifying}
          onClose={() => setVerifying(null)}
          onDone={async (msg) => {
            await refresh();
            setVerifying(null);
            toast(msg);
          }}
        />
      ) : null}
      {historyOf ? <RecordHistory record={historyOf} onClose={() => setHistoryOf(null)} /> : null}
      <ConfirmDialog
        open={Boolean(removing)}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={removing ? `Remove ${removing.allergenLabel}?` : ''}
        confirmLabel="Remove"
        tone="danger"
        loading={busy}
        error={removeError}
        onConfirm={remove}
      >
        The record is hidden from everyone. It stays in the audit history.
      </ConfirmDialog>
    </Panel>
  );
}

function AllergyDrawer({ student, record, onClose, onSaved }) {
  const { school, can } = useSchool();
  const [value, setValue] = useState(() => (record ? allergyValues(record) : emptyAllergy()));
  const [docs, setDocs] = useState(() =>
    (record?.sourceDocumentIds ?? []).map((id) => ({ id, filename: 'Source document' })),
  );
  const [keepVerified, setKeepVerified] = useState(false);
  const [errors, setErrors] = useState(/** @type {Record<string,string>} */ ({}));
  const [error, setError] = useState(/** @type {any} */ (null));
  const [busy, setBusy] = useState(false);
  const files = useStudentFiles(school.id, student.id);

  const submit = async (e) => {
    e.preventDefault();
    const body = { ...value, sourceDocumentIds: docs.map((d) => d.id) };
    const v = validate(allergyRecordInputSchema, body);
    setErrors(v.errors);
    if (!v.ok) return;
    setBusy(true);
    setError(null);
    try {
      const base = `/schools/${school.id}/students/${student.id}/allergies`;
      if (record) {
        await api(`${base}/${record.id}`, {
          method: 'PATCH',
          body:
            record.verificationStatus === 'verified' && keepVerified ? { ...body, keepVerified: true } : body,
        });
        await onSaved('Allergy updated');
      } else {
        await api(base, { method: 'POST', body: v.data });
        await onSaved('Allergy added');
      }
    } catch (err) {
      setErrors(serverFieldErrors(err));
      setError(err);
      setBusy(false);
    }
  };

  const otherFiles = (files.data ?? []).filter(
    (f) => f.status === 'ready' && !docs.some((d) => d.id === f.id),
  );
  return (
    <Drawer
      open
      onOpenChange={(o) => !o && onClose()}
      title={record ? `Edit ${record.allergenLabel}` : 'Add allergy'}
      description={`${student.firstName} ${student.lastName}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="allergy-form" loading={busy}>
            {record ? 'Save changes' : 'Add allergy'}
          </Button>
        </>
      }
    >
      <form id="allergy-form" onSubmit={submit} className="flex flex-col gap-5" noValidate>
        {error ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
        {record?.verificationStatus === 'verified' ? (
          <InlineAlert tone="warning" title="Editing a verified record">
            Saving sends it back to review
            {can('allergy.verify') ? ' unless you confirm the change matches the source.' : '.'}
            {can('allergy.verify') ? (
              <label className="mt-2 flex items-center gap-2">
                <input
                  type="checkbox"
                  className="accent-navy-800"
                  checked={keepVerified}
                  onChange={(e) => setKeepVerified(e.target.checked)}
                />
                This correction matches the verified source; keep it verified
              </label>
            ) : null}
          </InlineAlert>
        ) : null}
        <AllergyFields value={value} onChange={setValue} errors={errors} />
        <fieldset className="flex flex-col gap-3">
          <legend className="text-label font-medium">Source documents</legend>
          <FileList
            schoolId={school.id}
            files={docs}
            onRemove={(f) => setDocs(docs.filter((d) => d.id !== f.id))}
          />
          {otherFiles.length ? (
            <FormField label="Attach an existing document">
              <select
                className="h-10 rounded-md border border-border-strong bg-surface px-3"
                value=""
                onChange={(e) => {
                  const f = otherFiles.find((x) => x.id === e.target.value);
                  if (f) setDocs([...docs, f]);
                }}
              >
                <option value="">Choose…</option>
                {otherFiles.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.filename}
                  </option>
                ))}
              </select>
            </FormField>
          ) : null}
          <FileUploader
            schoolId={school.id}
            studentId={student.id}
            purpose="allergy_document"
            label="Upload a document"
            onUploaded={(f) => setDocs((d) => [...d, f])}
          />
        </fieldset>
      </form>
    </Drawer>
  );
}

function VerifyDialog({ student, record, decision, onClose, onDone }) {
  const { school } = useSchool();
  const [note, setNote] = useState('');
  const [error, setError] = useState(/** @type {any} */ (null));
  const [busy, setBusy] = useState(false);
  const confirm = async () => {
    const v = validate(allergyVerificationSchema, { decision, note });
    if (!v.ok) return;
    setBusy(true);
    try {
      await api(`/schools/${school.id}/students/${student.id}/allergies/${record.id}/verification`, {
        method: 'POST',
        body: v.data,
      });
      await onDone(decision === 'verified' ? 'Allergy verified' : 'Allergy marked as rejected');
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };
  return (
    <ConfirmDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={decision === 'verified' ? `Verify ${record.allergenLabel}?` : `Reject ${record.allergenLabel}?`}
      confirmLabel={decision === 'verified' ? 'Verify' : 'Reject'}
      tone={decision === 'verified' ? 'primary' : 'danger'}
      loading={busy}
      error={error}
      onConfirm={confirm}
    >
      <p className="mb-3">
        {decision === 'verified'
          ? 'Confirm you checked these details against the source. Verified records are shown to assigned teachers and the family.'
          : 'Rejected records are hidden from teachers and the family.'}
      </p>
      <FormField label="Note (optional)">
        <TextArea value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
      </FormField>
    </ConfirmDialog>
  );
}

function RecordHistory({ record, onClose }) {
  const { school } = useSchool();
  return (
    <Drawer
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Changes to ${record.allergenLabel}`}
      description="Earlier values, newest first."
    >
      <ol className="flex flex-col gap-4">
        {[...record.history].reverse().map((h, i) => (
          <li key={i} className="rounded-md border border-border p-3">
            <p className="font-medium">{humanize(h.action)}</p>
            <p className="text-body-sm text-text-muted">{formatDateTime(h.at, school.timezone)}</p>
            {Object.keys(h.previous).length ? (
              <dl className="mt-2 flex flex-col gap-1 text-body-sm">
                {Object.entries(h.previous).map(([k, val]) => (
                  <div key={k}>
                    <dt className="inline font-medium">{fieldLabel(k)} was: </dt>
                    <dd className="inline whitespace-pre-wrap">
                      {typeof val === 'object' && val !== null ? JSON.stringify(val) : String(val || '—')}
                    </dd>
                  </div>
                ))}
              </dl>
            ) : null}
          </li>
        ))}
      </ol>
    </Drawer>
  );
}
