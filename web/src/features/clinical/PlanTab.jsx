import { useState } from 'react';
import { CheckCircle2, FilePlus2, GitCompare, Pencil, Printer, Send, XCircle, FileHeart } from 'lucide-react';
import { planApprovalSchema, planRejectionSchema } from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { formatDate, formatDateTime } from '../../lib/format.js';
import { serverFieldErrors, validate } from '../../lib/forms.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Button,
  ButtonLink,
  Checkbox,
  ConfirmDialog,
  Drawer,
  EmptyState,
  FormField,
  InlineAlert,
  Panel,
  QueryState,
  TextArea,
  TextInput,
  useToast,
} from '../../components/ui/index.js';
import { FileList } from './FileUploader.jsx';
import { PlanEditor } from './PlanEditor.jsx';
import { PlanView } from './PlanView.jsx';
import { VersionDiff } from './VersionDiff.jsx';
import { usePlan, usePlanVersion, useRefreshClinical } from './hooks.js';
import { ClinicalChip } from './labels.jsx';

const day = (d) => (d ? formatDate(`${String(d).slice(0, 10)}T12:00:00Z`, 'UTC') : '—');

/** Today's date in the school's time zone (YYYY-MM-DD). */
export function schoolToday(timeZone, at = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}

export function PlanTab({ student }) {
  const { school, can, base } = useSchool();
  const plan = usePlan(school.id, student.id);
  const clinical = can('allergy.write') || can('plan.draft');
  const printTo = `${base}/students/${student.id}/plan/print`;
  const guidesTo = `${base}/guides?studentId=${student.id}`;

  if (!clinical) {
    return (
      <Panel
        title="Emergency plan"
        actions={
          plan.data?.current ? (
            <>
              <ButtonLink to={guidesTo} variant="tertiary" size="sm">
                Emergency guides
              </ButtonLink>
              <ButtonLink to={printTo} variant="secondary" size="sm" icon={Printer}>
                Print
              </ButtonLink>
            </>
          ) : null
        }
      >
        <QueryState
          query={plan}
          empty={(d) => !d.current}
          emptyState={
            <EmptyState
              icon={FileHeart}
              title="No approved emergency plan"
              description="Only plans approved by the school nurse appear here. Check with the nurse if you expected one."
            />
          }
        >
          {(d) => <PlanView version={d.current} />}
        </QueryState>
      </Panel>
    );
  }
  return (
    <QueryState query={plan}>
      {(d) => <ClinicalPlan student={student} plan={d} printTo={printTo} guidesTo={guidesTo} />}
    </QueryState>
  );
}

function ClinicalPlan({ student, plan, printTo, guidesTo }) {
  const { school, can } = useSchool();
  const refresh = useRefreshClinical(school.id, student.id);
  const toast = useToast();
  const [mode, setMode] = useState(/** @type {'view'|'edit'|'new'} */ ('view'));
  const [compare, setCompare] = useState(false);
  const [approving, setApproving] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [submitError, setSubmitError] = useState(/** @type {any} */ (null));
  const [submitting, setSubmitting] = useState(false);
  const [viewing, setViewing] = useState(/** @type {string|null} */ (null));
  const open = plan.open;
  const current = plan.current;
  const canDraft = can('plan.draft');
  const canApprove = can('plan.approve');

  const done = async (msg) => {
    await refresh();
    setMode('view');
    toast(msg);
  };
  const submit = async () => {
    setSubmitting(true);
    setSubmitError(null);
    try {
      await api(`/schools/${school.id}/students/${student.id}/plan/versions/${open.id}/submit`, {
        method: 'POST',
      });
      await done('Draft submitted for approval');
    } catch (e) {
      setSubmitError(e);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <Panel
        title="Emergency plan"
        actions={
          <>
            {current ? (
              <ButtonLink to={guidesTo} variant="tertiary" size="sm">
                Emergency guides
              </ButtonLink>
            ) : null}
            {current ? (
              <ButtonLink to={printTo} variant="secondary" size="sm" icon={Printer}>
                Print approved plan
              </ButtonLink>
            ) : null}
            {canDraft && !open && mode === 'view' ? (
              <Button size="sm" icon={FilePlus2} onClick={() => setMode('new')}>
                {current ? 'Start new version' : 'Create plan'}
              </Button>
            ) : null}
          </>
        }
      >
        <div className="flex flex-wrap items-center gap-3">
          <ClinicalChip status={plan.status} />
          {plan.nextReviewDate ? (
            <span className="text-body-sm text-text-muted">Review by {day(plan.nextReviewDate)}</span>
          ) : null}
          {open ? (
            <span className="text-body-sm text-text-muted">
              Version {open.versionNumber} is{' '}
              {open.status === 'draft' ? 'being drafted' : 'waiting for approval'}. Teachers and families do
              not see it.
            </span>
          ) : null}
        </div>
      </Panel>

      {mode === 'new' ? (
        <Panel title={current ? `New version (based on version ${current.versionNumber})` : 'New plan'}>
          <PlanEditor
            student={student}
            basis={current}
            onCancel={() => setMode('view')}
            onSaved={() => done('Draft created')}
          />
        </Panel>
      ) : null}

      {open && mode !== 'new' ? (
        <Panel
          title={`Version ${open.versionNumber} — ${open.status === 'draft' ? 'draft' : 'submitted'}`}
          actions={
            mode === 'view' ? (
              <>
                {current ? (
                  <Button
                    variant="tertiary"
                    size="sm"
                    icon={GitCompare}
                    aria-pressed={compare}
                    onClick={() => setCompare(!compare)}
                  >
                    {compare ? 'Hide changes' : 'Compare with approved'}
                  </Button>
                ) : null}
                {canDraft && open.status === 'draft' ? (
                  <>
                    <Button variant="secondary" size="sm" icon={Pencil} onClick={() => setMode('edit')}>
                      Edit draft
                    </Button>
                    <Button size="sm" icon={Send} loading={submitting} onClick={submit}>
                      Submit for approval
                    </Button>
                  </>
                ) : null}
                {canApprove ? (
                  <Button variant="tertiary" size="sm" icon={XCircle} onClick={() => setRejecting(true)}>
                    Reject
                  </Button>
                ) : null}
                {canApprove && open.status === 'submitted' ? (
                  <Button size="sm" icon={CheckCircle2} onClick={() => setApproving(true)}>
                    Approve
                  </Button>
                ) : null}
              </>
            ) : null
          }
        >
          {submitError ? <InlineAlert tone="danger">{submitError.message}</InlineAlert> : null}
          {mode === 'edit' ? (
            <PlanEditor
              student={student}
              version={open}
              onCancel={() => setMode('view')}
              onSaved={() => done('Draft saved')}
            />
          ) : compare && current ? (
            <VersionDiff
              before={current}
              after={open}
              beforeLabel={`Version ${current.versionNumber}`}
              afterLabel={`Version ${open.versionNumber}`}
            />
          ) : (
            <div className="flex flex-col gap-4">
              {open.changeSummary ? (
                <p className="text-body-sm text-text-muted">What changed: {open.changeSummary}</p>
              ) : null}
              {open.sourceDocumentIds?.length ? (
                <FileList
                  schoolId={school.id}
                  files={open.sourceDocumentIds.map((id) => ({ id, filename: 'Signed source plan' }))}
                />
              ) : (
                <InlineAlert tone="warning">
                  No signed source document is attached to this version.
                </InlineAlert>
              )}
              <PlanView version={open} />
            </div>
          )}
        </Panel>
      ) : null}

      {current ? (
        <Panel title="Approved plan in use">
          <PlanView version={current} />
        </Panel>
      ) : !open && mode === 'view' ? (
        <Panel>
          <EmptyState
            icon={FileHeart}
            title="No emergency plan yet"
            description={
              canDraft ? 'Create a plan from the signed source document.' : 'A nurse can create one.'
            }
          />
        </Panel>
      ) : null}

      {plan.versions.length ? (
        <Panel title="Versions" padded={false}>
          <ul className="divide-y divide-border">
            {plan.versions.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                <span className="font-medium">Version {v.versionNumber}</span>
                <ClinicalChip status={v.status} />
                <span className="min-w-0 flex-1 truncate text-body-sm text-text-muted">
                  {v.changeSummary || 'No summary'} ·{' '}
                  {formatDateTime(v.approvedAt ?? v.createdAt, school.timezone)}
                </span>
                <Button variant="tertiary" size="sm" onClick={() => setViewing(v.id)}>
                  View <span className="sr-only">version {v.versionNumber}</span>
                </Button>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      {viewing ? (
        <VersionDrawer student={student} plan={plan} versionId={viewing} onClose={() => setViewing(null)} />
      ) : null}
      {approving ? (
        <ApproveDrawer
          student={student}
          version={open}
          onClose={() => setApproving(false)}
          onDone={async () => {
            setApproving(false);
            await done('Plan approved and published');
          }}
        />
      ) : null}
      {rejecting ? (
        <RejectDialog
          student={student}
          version={open}
          onClose={() => setRejecting(false)}
          onDone={async () => {
            setRejecting(false);
            await done('Draft rejected');
          }}
        />
      ) : null}
    </div>
  );
}

function VersionDrawer({ student, plan, versionId, onClose }) {
  const { school } = useSchool();
  const idx = plan.versions.findIndex((v) => v.id === versionId);
  const prevId = plan.versions[idx + 1]?.id;
  const v = usePlanVersion(school.id, student.id, versionId);
  const prev = usePlanVersion(school.id, student.id, prevId);
  const [tab, setTab] = useState(/** @type {'text'|'changes'} */ ('text'));
  return (
    <Drawer
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Version ${plan.versions[idx]?.versionNumber}`}
      width="lg"
    >
      <QueryState query={v}>
        {(version) => (
          <div className="flex flex-col gap-4">
            {prevId ? (
              <div role="group" aria-label="View" className="flex gap-2">
                <Button
                  size="sm"
                  variant={tab === 'text' ? 'primary' : 'secondary'}
                  aria-pressed={tab === 'text'}
                  onClick={() => setTab('text')}
                >
                  Text
                </Button>
                <Button
                  size="sm"
                  variant={tab === 'changes' ? 'primary' : 'secondary'}
                  aria-pressed={tab === 'changes'}
                  onClick={() => setTab('changes')}
                >
                  Changes from version {version.versionNumber - 1}
                </Button>
              </div>
            ) : null}
            {version.rejectionReason ? (
              <InlineAlert tone="warning">Rejected: {version.rejectionReason}</InlineAlert>
            ) : null}
            {version.contentHash ? (
              <p className="font-mono text-body-sm break-all text-text-muted">
                Content fingerprint: {version.contentHash}
              </p>
            ) : null}
            {tab === 'changes' && prevId ? (
              <QueryState query={prev}>
                {(p) => (
                  <VersionDiff
                    before={p}
                    after={version}
                    beforeLabel={`Version ${p.versionNumber}`}
                    afterLabel={`Version ${version.versionNumber}`}
                  />
                )}
              </QueryState>
            ) : (
              <PlanView version={version} />
            )}
          </div>
        )}
      </QueryState>
    </Drawer>
  );
}

function ApproveDrawer({ student, version, onClose, onDone }) {
  const { school } = useSchool();
  const today = schoolToday(school.timezone);
  const [f, setF] = useState({
    approvingAuthority: {
      name: version.structured?.physician?.name ?? '',
      credential: '',
      organization: version.structured?.physician?.organization ?? '',
    },
    approvalDate: today,
    reviewDate: '',
    attestation: false,
  });
  const [errors, setErrors] = useState(/** @type {Record<string,string>} */ ({}));
  const [error, setError] = useState(/** @type {any} */ (null));
  const [busy, setBusy] = useState(false);
  const setAuth = (patch) => setF({ ...f, approvingAuthority: { ...f.approvingAuthority, ...patch } });

  const submit = async (e) => {
    e.preventDefault();
    const v = validate(planApprovalSchema, f);
    const errs = { ...(v.errors ?? {}) };
    if (f.approvalDate > today) errs.approvalDate = 'The approval date cannot be in the future.';
    if (f.reviewDate && f.reviewDate <= today) errs.reviewDate = 'The review date must be in the future.';
    setErrors(errs);
    if (!v.ok || Object.keys(errs).length) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/schools/${school.id}/students/${student.id}/plan/versions/${version.id}/approve`, {
        method: 'POST',
        body: v.data,
      });
      await onDone();
    } catch (err) {
      setErrors(serverFieldErrors(err));
      setError(err);
      setBusy(false);
    }
  };
  return (
    <Drawer
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Approve version ${version.versionNumber}`}
      description="Once approved, this version cannot be changed. It replaces the current plan for teachers and the family."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="approve-plan" loading={busy}>
            Approve and publish
          </Button>
        </>
      }
    >
      <form id="approve-plan" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {error ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
        <p className="text-body-sm text-text-muted">
          Enter the clinician who signed the source plan, as written on it.
        </p>
        <FormField label="Signed by (clinician name)" required error={errors['approvingAuthority.name']}>
          <TextInput
            value={f.approvingAuthority.name}
            maxLength={120}
            onChange={(e) => setAuth({ name: e.target.value })}
          />
        </FormField>
        <FormField
          label="Credential"
          hint="For example MD, DO, NP"
          error={errors['approvingAuthority.credential']}
        >
          <TextInput
            value={f.approvingAuthority.credential}
            maxLength={80}
            onChange={(e) => setAuth({ credential: e.target.value })}
          />
        </FormField>
        <FormField label="Practice or organization" error={errors['approvingAuthority.organization']}>
          <TextInput
            value={f.approvingAuthority.organization}
            maxLength={160}
            onChange={(e) => setAuth({ organization: e.target.value })}
          />
        </FormField>
        <FormField label="Date signed" required error={errors.approvalDate}>
          <TextInput
            type="date"
            max={today}
            value={f.approvalDate}
            onChange={(e) => setF({ ...f, approvalDate: e.target.value })}
          />
        </FormField>
        <FormField
          label="Review by"
          required
          hint="The plan is marked expired after this date."
          error={errors.reviewDate}
        >
          <TextInput
            type="date"
            min={today}
            value={f.reviewDate}
            onChange={(e) => setF({ ...f, reviewDate: e.target.value })}
          />
        </FormField>
        <Checkbox
          label="I confirm this text matches the signed source plan"
          checked={f.attestation}
          onCheckedChange={(v) => setF({ ...f, attestation: v === true })}
        />
        {errors.attestation ? (
          <p className="text-body-sm font-medium text-red-700">{errors.attestation}</p>
        ) : null}
      </form>
    </Drawer>
  );
}

function RejectDialog({ student, version, onClose, onDone }) {
  const { school } = useSchool();
  const [reason, setReason] = useState('');
  const [fieldError, setFieldError] = useState('');
  const [error, setError] = useState(/** @type {any} */ (null));
  const [busy, setBusy] = useState(false);
  const confirm = async () => {
    const v = validate(planRejectionSchema, { reason });
    if (!v.ok) {
      setFieldError(v.errors?.reason ?? 'Give a reason.');
      return;
    }
    setBusy(true);
    try {
      await api(`/schools/${school.id}/students/${student.id}/plan/versions/${version.id}/reject`, {
        method: 'POST',
        body: v.data,
      });
      await onDone();
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };
  return (
    <ConfirmDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Reject version ${version.versionNumber}?`}
      confirmLabel="Reject"
      tone="danger"
      loading={busy}
      error={error}
      onConfirm={confirm}
    >
      <p className="mb-3">
        The draft is closed and kept in the version list. The approved plan, if any, stays in use.
      </p>
      <FormField label="Reason" required error={fieldError}>
        <TextArea value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} />
      </FormField>
    </ConfirmDialog>
  );
}
