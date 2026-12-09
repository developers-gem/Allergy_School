import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { FileHeart, Plus, Printer, TriangleAlert } from 'lucide-react';
import { changeRequestInputSchema } from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { formatDateTime, humanize, personName } from '../../lib/format.js';
import { serverFieldErrors, validate } from '../../lib/forms.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Breadcrumbs,
  Button,
  ConfirmDialog,
  Drawer,
  EmptyState,
  ErrorState,
  FormField,
  InlineAlert,
  Panel,
  Select,
  Skeleton,
  TextArea,
  useToast,
} from '../../components/ui/index.js';
import { AllergyFields, allergyValues } from './AllergyForm.jsx';
import { FileList, FileUploader } from './FileUploader.jsx';
import { useFamilyStudent, useRefreshClinical } from './hooks.js';
import { ClinicalChip, RecordedSeverity } from './labels.jsx';
import { PlanView } from './PlanView.jsx';
import { PlanQuestionsPanel, TranslatedPlanPanel } from '../family/FamilyPlanPanels.jsx';
import { FamilyIncidentsPanel } from '../incidents/FamilyIncidentsPanel.jsx';

const KIND_LABEL = { add: 'Add an allergy', update: 'Change an allergy', remove: 'Remove an allergy' };

/**
 * Family view of one linked child: verified allergies, the approved plan, and the family's own
 * update requests. Families never edit the record directly; a nurse reviews every request.
 */
export function ChildDetailPage() {
  const { studentId = '' } = useParams();
  const { school, base, can } = useSchool();
  const q = useFamilyStudent(school.id, studentId);
  const [proposing, setProposing] = useState(/** @type {any} */ (null));
  const [withdrawing, setWithdrawing] = useState(/** @type {any} */ (null));
  const [wError, setWError] = useState(null);
  const [busy, setBusy] = useState(false);
  const refresh = useRefreshClinical(school.id, studentId);
  const toast = useToast();
  const crumbs = [{ label: 'My children', to: `${base}/children` }];

  if (q.isPending) return <Skeleton className="h-96" />;
  if (q.isError) {
    const notFound = /** @type {any} */ (q.error).status === 404;
    return (
      <>
        <Breadcrumbs items={[...crumbs, { label: 'Child' }]} />
        <ErrorState
          title={notFound ? 'Child not found' : 'This could not be loaded'}
          error={notFound ? { message: 'This child is not linked to your account in this school.' } : q.error}
          onRetry={notFound ? undefined : () => q.refetch()}
        />
      </>
    );
  }
  const d = q.data;
  const open = d.changeRequests.filter((r) => r.status === 'submitted');

  const withdraw = async () => {
    setBusy(true);
    setWError(null);
    try {
      await api(
        `/schools/${school.id}/family/students/${studentId}/change-requests/${withdrawing.id}/withdraw`,
        { method: 'POST' },
      );
      await refresh();
      setWithdrawing(null);
      toast('Update withdrawn');
    } catch (e) {
      setWError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Breadcrumbs items={[...crumbs, { label: personName(d.student) }]} />
      <header className="flex flex-col gap-1">
        <h1 className="text-h1 font-semibold">{personName(d.student)}</h1>
        <p className="text-body-sm text-text-muted">
          {school.name} · You are listed as {humanize(d.relationship).toLowerCase()}
        </p>
      </header>

      <Panel
        title="Allergies on record"
        padded={false}
        actions={
          d.canSubmitUpdates ? (
            <Button size="sm" icon={Plus} onClick={() => setProposing({ kind: 'add' })}>
              Tell the nurse about an allergy
            </Button>
          ) : null
        }
      >
        <p className="border-b border-border px-5 py-3 text-body-sm text-text-muted">
          These are the allergies the school nurse has verified. Changes you send are reviewed by the nurse
          before they appear here.
        </p>
        {d.allergies.length === 0 ? (
          <EmptyState
            icon={TriangleAlert}
            title="No verified allergies yet"
            description="If your child has allergies, tell the nurse using the button above or contact the school."
          />
        ) : (
          <ul className="divide-y divide-border">
            {d.allergies.map((a) => (
              <li key={a.id} className="flex flex-col gap-2 px-5 py-4">
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="flex-1 text-h3 font-semibold">{a.allergenLabel}</h2>
                  <ClinicalChip status={a.verificationStatus} />
                </div>
                <dl className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <dt className="text-label font-medium text-text-muted">Severity</dt>
                    <dd>
                      <RecordedSeverity severity={a.recordedSeverity} />
                    </dd>
                  </div>
                  <div>
                    <dt className="text-label font-medium text-text-muted">Symptoms</dt>
                    <dd className="whitespace-pre-wrap">{a.documentedSymptoms || '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-label font-medium text-text-muted">How the school avoids it</dt>
                    <dd className="whitespace-pre-wrap">{a.avoidanceInstructions || '—'}</dd>
                  </div>
                </dl>
                {d.canSubmitUpdates ? (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setProposing({ kind: 'update', record: a })}
                    >
                      Suggest a change <span className="sr-only">to {a.allergenLabel}</span>
                    </Button>
                    <Button
                      size="sm"
                      variant="tertiary"
                      onClick={() => setProposing({ kind: 'remove', record: a })}
                    >
                      Ask to remove <span className="sr-only">{a.allergenLabel}</span>
                    </Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {!d.canSubmitUpdates ? (
          <p className="border-t border-border px-5 py-3 text-body-sm text-text-muted">
            The school has set your account to view only. Contact the school office to report changes.
          </p>
        ) : null}
      </Panel>

      <Panel title="Emergency plan">
        {d.plan.current ? (
          <PlanView version={d.plan.current} />
        ) : (
          <EmptyState
            icon={FileHeart}
            title="No approved emergency plan"
            description="When the nurse approves a plan, it appears here."
          />
        )}
        {d.plan.current ? (
          <Button
            className="mt-4 print:hidden"
            variant="secondary"
            size="sm"
            icon={Printer}
            onClick={() => window.print()}
          >
            Print
          </Button>
        ) : null}
      </Panel>

      {d.plan.current ? <TranslatedPlanPanel studentId={studentId} /> : null}
      {d.plan.current && can('planQuestion.ask') ? <PlanQuestionsPanel studentId={studentId} /> : null}
      <FamilyIncidentsPanel studentId={studentId} />

      <Panel title="Your updates" padded={false}>
        {d.changeRequests.length === 0 ? (
          <p className="px-5 py-4 text-body-sm text-text-muted">You have not sent any updates.</p>
        ) : (
          <ul className="divide-y divide-border">
            {d.changeRequests.map((r) => (
              <li key={r.id} className="flex flex-wrap items-start gap-3 px-5 py-3">
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="font-medium">
                    {KIND_LABEL[r.kind]}: {r.allergenLabel ?? '—'}
                  </span>
                  <span className="text-body-sm text-text-muted">
                    Sent {formatDateTime(r.createdAt, school.timezone)}
                  </span>
                  {r.reviewerNotes ? (
                    <span className="text-body-sm">Nurse’s note: {r.reviewerNotes}</span>
                  ) : null}
                </div>
                <ClinicalChip status={r.status} />
                {r.status === 'submitted' ? (
                  <Button size="sm" variant="tertiary" onClick={() => setWithdrawing(r)}>
                    Withdraw <span className="sr-only">update about {r.allergenLabel}</span>
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {open.length ? (
          <p className="border-t border-border px-5 py-3 text-body-sm text-text-muted">
            {open.length} update{open.length > 1 ? 's are' : ' is'} waiting for the nurse.
          </p>
        ) : null}
      </Panel>

      {proposing ? (
        <ChangeRequestDrawer
          studentId={studentId}
          allergies={d.allergies}
          initial={proposing}
          onClose={() => setProposing(null)}
          onSent={async () => {
            await refresh();
            setProposing(null);
            toast('Sent to the school nurse for review');
          }}
        />
      ) : null}
      <ConfirmDialog
        open={Boolean(withdrawing)}
        onOpenChange={(o) => !o && setWithdrawing(null)}
        title="Withdraw this update?"
        confirmLabel="Withdraw"
        loading={busy}
        error={wError}
        onConfirm={withdraw}
      >
        The nurse will no longer see it in their queue.
      </ConfirmDialog>
    </>
  );
}

function ChangeRequestDrawer({ studentId, allergies, initial, onClose, onSent }) {
  const { school } = useSchool();
  const [kind, setKind] = useState(initial.kind);
  const [recordId, setRecordId] = useState(initial.record?.id ?? allergies[0]?.id ?? '');
  const record = allergies.find((a) => a.id === recordId);
  const [proposed, setProposed] = useState(() =>
    allergyValues(initial.record ?? null, { withSource: false }),
  );
  const [message, setMessage] = useState('');
  const [docs, setDocs] = useState(/** @type {any[]} */ ([]));
  const [errors, setErrors] = useState(/** @type {Record<string,string>} */ ({}));
  const [error, setError] = useState(/** @type {any} */ (null));
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    const body = {
      kind,
      ...(kind !== 'add' ? { allergyRecordId: recordId } : {}),
      ...(kind !== 'remove' ? { proposed } : {}),
      message,
      documentIds: docs.map((d) => d.id),
    };
    const v = validate(changeRequestInputSchema, body);
    setErrors(v.errors ?? {});
    if (!v.ok) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/schools/${school.id}/family/students/${studentId}/change-requests`, {
        method: 'POST',
        body: v.data,
      });
      await onSent();
    } catch (err) {
      setErrors(serverFieldErrors(err));
      setError(err);
      setBusy(false);
    }
  };
  const fieldErrors = Object.fromEntries(
    Object.entries(errors)
      .filter(([k]) => k.startsWith('proposed.'))
      .map(([k, v]) => [k.slice(9), v]),
  );

  return (
    <Drawer
      open
      onOpenChange={(o) => !o && onClose()}
      title="Send an update to the nurse"
      description="The nurse checks every update before the record changes. In an emergency, call the school."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="change-request" loading={busy}>
            Send for review
          </Button>
        </>
      }
    >
      <form id="change-request" onSubmit={submit} className="flex flex-col gap-5" noValidate>
        {error ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
        <FormField label="What would you like to do?">
          <Select
            value={kind}
            onChange={(e) => {
              setKind(e.target.value);
              if (e.target.value === 'add') setProposed(allergyValues(null, { withSource: false }));
              else if (record) setProposed(allergyValues(record, { withSource: false }));
            }}
          >
            <option value="add">{KIND_LABEL.add}</option>
            {allergies.length ? <option value="update">{KIND_LABEL.update}</option> : null}
            {allergies.length ? <option value="remove">{KIND_LABEL.remove}</option> : null}
          </Select>
        </FormField>
        {kind !== 'add' ? (
          <FormField label="Which allergy?" error={errors.allergyRecordId}>
            <Select
              value={recordId}
              onChange={(e) => {
                setRecordId(e.target.value);
                const r = allergies.find((a) => a.id === e.target.value);
                if (r) setProposed(allergyValues(r, { withSource: false }));
              }}
            >
              {allergies.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.allergenLabel}
                </option>
              ))}
            </Select>
          </FormField>
        ) : null}
        {kind !== 'remove' ? (
          <AllergyFields
            value={proposed}
            onChange={setProposed}
            errors={fieldErrors}
            showSource={false}
            family
          />
        ) : null}
        <FormField
          label={kind === 'remove' ? 'Why should it be removed?' : 'Message to the nurse (optional)'}
          required={kind === 'remove'}
          error={errors.message}
        >
          <TextArea value={message} maxLength={1000} onChange={(e) => setMessage(e.target.value)} />
        </FormField>
        <fieldset className="flex flex-col gap-2">
          <legend className="text-label font-medium">Doctor’s form or letter (recommended)</legend>
          <FileList
            schoolId={school.id}
            files={docs}
            onRemove={(f) => setDocs(docs.filter((x) => x.id !== f.id))}
          />
          {docs.length < 5 ? (
            <FileUploader
              schoolId={school.id}
              studentId={studentId}
              purpose="allergy_document"
              label="Attach a document"
              onUploaded={(f) => setDocs((cur) => [...cur, f])}
            />
          ) : null}
        </fieldset>
      </form>
    </Drawer>
  );
}
