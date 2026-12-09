import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Printer, Siren, Sparkles, X } from 'lucide-react';
import {
  INCIDENT_CATEGORIES,
  INCIDENT_FOLLOW_UP_CATEGORIES,
  INCIDENT_RECORDABLE_EVENT_TYPES,
  INCIDENT_REPORT_SECTION_KEYS,
  INCIDENT_SIGN_ATTESTATION,
  incidentAddendumSchema,
  incidentEventInputSchema,
  incidentReportInputSchema,
} from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { formatDateTime, personName } from '../../lib/format.js';
import { serverFieldErrors, validate } from '../../lib/forms.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Breadcrumbs,
  Button,
  ButtonLink,
  Checkbox,
  ConfirmDialog,
  ErrorState,
  FormField,
  IconButton,
  InlineAlert,
  PageHeader,
  Panel,
  Select,
  Skeleton,
  Tag,
  TextArea,
  TextInput,
  useToast,
} from '../../components/ui/index.js';
import {
  EVENT_LABEL,
  FOLLOW_UP_LABEL,
  INCIDENT_CATEGORY_LABEL,
  INCIDENT_STATUS,
  SECTION_TITLE,
  clockTime,
  eventSummary,
  localInputValue,
} from './labels.js';
import { TaskFormDrawer } from '../tasks/TaskFormDrawer.jsx';

const AI_MESSAGES = {
  disabled: 'AI help is turned off for this school. Write the report from the timeline yourself.',
  failed: 'The AI service did not respond. Write the report yourself or try again later.',
  refused: 'The AI service declined this request. Write the report yourself.',
  rejected_validation:
    'The AI draft did not pass our checks (for example, a sentence cited no timeline entry or used a time that was not recorded) and was discarded. Write the report yourself.',
};

const refsLabel = (refs) => (refs.length ? `Entries ${refs.join(', ')}` : 'No entries cited');

/** A recorded incident: timeline, the nurse's report (draft → signed), and addenda. */
export function IncidentPage() {
  const { incidentId = '' } = useParams();
  const { school, base } = useSchool();
  const key = ['incidents', school.id, 'one', incidentId];
  const q = useQuery({
    queryKey: key,
    queryFn: () => api(`/schools/${school.id}/incidents/${incidentId}`),
  });
  if (q.isPending) return <Skeleton className="h-96" />;
  if (q.isError)
    return (
      <>
        <Breadcrumbs items={[{ label: 'Incidents', to: `${base}/incidents` }, { label: 'Incident' }]} />
        <ErrorState
          title={
            /** @type {any} */ (q.error).status === 404 ? 'Incident not found' : 'This could not be loaded'
          }
          error={q.error}
        />
      </>
    );
  const inc = q.data;
  const st = INCIDENT_STATUS[inc.status];
  return (
    <>
      <PageHeader
        breadcrumbs={
          <Breadcrumbs items={[{ label: 'Incidents', to: `${base}/incidents` }, { label: inc.reference }]} />
        }
        title={`Incident ${inc.reference}`}
        description={`${inc.student ? personName(inc.student) : 'Student'} · ${INCIDENT_CATEGORY_LABEL[inc.category]} · ${formatDateTime(inc.occurredAt, school.timezone)}${inc.location ? ` · ${inc.location}` : ''}`}
        actions={
          <>
            <Tag tone={/** @type {any} */ (st.tone)}>{st.label}</Tag>
            {inc.status === 'signed' ? (
              <Button variant="secondary" icon={Printer} onClick={() => window.print()}>
                Print
              </Button>
            ) : null}
          </>
        }
      />
      {inc.status === 'active' ? (
        <InlineAlert tone="danger" title="This emergency is still active">
          <ButtonLink to={`${base}/emergency/${inc.id}`} variant="danger" icon={Siren} className="mt-2">
            Open emergency mode
          </ButtonLink>
        </InlineAlert>
      ) : null}
      <div className="grid gap-4 xl:grid-cols-[2fr_3fr]">
        <Timeline inc={inc} queryKey={key} />
        <div className="flex flex-col gap-4">
          {inc.canReview && inc.status === 'ended' ? (
            <ReportEditor inc={inc} queryKey={key} />
          ) : inc.report?.status === 'signed' ? (
            <SignedReport inc={inc} />
          ) : inc.status === 'active' ? null : (
            <Panel title="Report">
              <p>The school nurse is reviewing this incident and will write the report.</p>
            </Panel>
          )}
          {inc.status === 'signed' ? <Addenda inc={inc} queryKey={key} /> : null}
        </div>
      </div>
    </>
  );
}

function Timeline({ inc, queryKey }) {
  const { school } = useSchool();
  const [adding, setAdding] = useState(false);
  return (
    <Panel
      title="Timeline"
      actions={
        inc.canRecord && inc.status !== 'active' ? (
          <Button size="sm" variant="secondary" onClick={() => setAdding((a) => !a)}>
            {adding ? 'Cancel' : 'Add an entry'}
          </Button>
        ) : null
      }
    >
      <p className="mb-3 text-body-sm text-text-muted">
        Entries are never edited. A mistake is fixed with a correction that points at the entry.
      </p>
      {adding ? <AddEntryForm inc={inc} queryKey={queryKey} onDone={() => setAdding(false)} /> : null}
      <ol className="flex flex-col gap-3">
        {inc.events.map((e) => (
          <li key={e.id} className="border-l-4 border-navy-600 pl-3">
            <p className="font-semibold">
              <span className="mr-2 text-body-sm text-text-muted">#{e.seq}</span>
              <span className="font-mono">{clockTime(e.occurredAt, school.timezone)}</span> {eventSummary(e)}
            </p>
            {e.text ? <p className="whitespace-pre-wrap">{e.text}</p> : null}
            <p className="text-body-sm text-text-muted">
              {e.recordedBy.name} · recorded {formatDateTime(e.recordedAt, school.timezone)}
            </p>
          </li>
        ))}
      </ol>
    </Panel>
  );
}

function AddEntryForm({ inc, queryKey, onDone }) {
  const { school } = useSchool();
  const qc = useQueryClient();
  const [type, setType] = useState('note');
  const [when, setWhen] = useState(localInputValue());
  const [detail, setDetail] = useState({ device: '', to: '', text: '', correctsEventId: '' });
  const [errors, setErrors] = useState(/** @type {Record<string,string>} */ ({}));
  const [error, setError] = useState(/** @type {any} */ (null));
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setDetail((d) => ({ ...d, [k]: e.target.value }));
  const submit = async () => {
    const at = when ? new Date(when) : null;
    const v = validate(incidentEventInputSchema, {
      type,
      occurredAt: at && !Number.isNaN(at.getTime()) ? at.toISOString() : undefined,
      device: type === 'epinephrine_given' ? detail.device : '',
      to: type === 'handover' ? detail.to : '',
      text: detail.text,
      correctsEventId: type === 'correction' ? detail.correctsEventId || undefined : undefined,
      clientEventId: crypto.randomUUID(),
    });
    setErrors(v.errors ?? {});
    if (!v.ok) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/schools/${school.id}/incidents/${inc.id}/events`, { method: 'POST', body: v.data });
      await qc.invalidateQueries({ queryKey });
      onDone();
    } catch (e) {
      setErrors(serverFieldErrors(e));
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mb-4 flex flex-col gap-3 rounded-md border border-border p-3">
      {error ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
      <FormField label="Entry type">
        <Select value={type} onChange={(e) => setType(e.target.value)}>
          {INCIDENT_RECORDABLE_EVENT_TYPES.map((t) => (
            <option key={t} value={t}>
              {EVENT_LABEL[t]}
            </option>
          ))}
        </Select>
      </FormField>
      <FormField label="When it happened" error={errors.occurredAt}>
        <TextInput type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
      </FormField>
      {type === 'epinephrine_given' ? (
        <FormField label="Device or product (optional)">
          <TextInput value={detail.device} maxLength={120} onChange={set('device')} />
        </FormField>
      ) : null}
      {type === 'handover' ? (
        <FormField label="Who took over" required error={errors.to}>
          <TextInput value={detail.to} maxLength={160} onChange={set('to')} />
        </FormField>
      ) : null}
      {type === 'correction' ? (
        <FormField label="Entry to correct" required error={errors.correctsEventId}>
          <Select value={detail.correctsEventId} onChange={set('correctsEventId')}>
            <option value="">Choose an entry</option>
            {inc.events.map((e) => (
              <option key={e.id} value={e.id}>
                #{e.seq} {clockTime(e.occurredAt, school.timezone)} {EVENT_LABEL[e.type]}
              </option>
            ))}
          </Select>
        </FormField>
      ) : null}
      <FormField
        label={type === 'note' || type === 'correction' ? 'Text' : 'Details (optional)'}
        required={type === 'note' || type === 'correction'}
        error={errors.text}
      >
        <TextArea rows={3} value={detail.text} maxLength={2000} onChange={set('text')} />
      </FormField>
      <div>
        <Button loading={busy} onClick={submit}>
          Add entry
        </Button>
      </div>
    </div>
  );
}

function bodyFromReport(r, inc) {
  return {
    category: r?.category ?? inc.category,
    location: r?.location ?? inc.location ?? '',
    sections: Object.fromEntries(
      INCIDENT_REPORT_SECTION_KEYS.map((k) => {
        const s = r?.sections.find((x) => x.key === k);
        return [k, { text: s?.text ?? '', eventRefs: s?.eventRefs ?? [] }];
      }),
    ),
    followUps: (r?.followUps ?? []).map((f) => ({ category: f.category, text: f.text })),
    missing: (r?.missingInformation ?? []).join('\n'),
    familySummary: r?.familySummary ?? '',
  };
}

function toPayload(form) {
  return {
    category: form.category,
    location: form.location.trim(),
    sections: INCIDENT_REPORT_SECTION_KEYS.filter(
      (k) => form.sections[k].text.trim() || form.sections[k].eventRefs.length,
    ).map((k) => ({
      key: k,
      text: form.sections[k].text.trim(),
      eventRefs: [...form.sections[k].eventRefs].sort((a, b) => Number(a) - Number(b)),
    })),
    followUps: form.followUps
      .filter((f) => f.text.trim())
      .map((f) => ({ category: f.category, text: f.text.trim() })),
    missingInformation: form.missing
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean),
    familySummary: form.familySummary.trim(),
  };
}

/**
 * The nurse's report. An optional AI draft (built from the timeline only, every sentence citing
 * entries) fills the editor and stays visible in a marked frame. Saving keeps it a draft; signing
 * makes it the official record.
 */
function ReportEditor({ inc, queryKey }) {
  const { school, can } = useSchool();
  const qc = useQueryClient();
  const toast = useToast();
  const saved = inc.report;
  const stamp = saved ? `${saved.editedAt ?? ''}|${saved.aiRun?.completedAt ?? ''}` : 'none';
  const [loaded, setLoaded] = useState(/** @type {string|null} */ (null));
  const [form, setForm] = useState(() => bodyFromReport(saved, inc));
  const [errors, setErrors] = useState(/** @type {Record<string,string>} */ ({}));
  const [error, setError] = useState(/** @type {any} */ (null));
  const [busy, setBusy] = useState(/** @type {string|null} */ (null));
  const [aiNotice, setAiNotice] = useState(/** @type {string|null} */ (null));
  const [signing, setSigning] = useState(false);
  const [attest, setAttest] = useState(false);
  useEffect(() => {
    if (loaded === stamp) return;
    setForm(bodyFromReport(saved, inc));
    setLoaded(stamp);
  }, [saved, inc, stamp, loaded]);

  const savedPayload = saved ? JSON.stringify(toPayload(bodyFromReport(saved, inc))) : null;
  const dirty = !saved || savedPayload !== JSON.stringify(toPayload(form));
  const canSign = Boolean(saved && saved.sections.some((s) => s.text.trim())) && !dirty;

  const run = async (name, fn) => {
    setBusy(name);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setErrors(serverFieldErrors(e));
      setError(e);
    } finally {
      setBusy(null);
    }
  };
  const refresh = () => qc.invalidateQueries({ queryKey: ['incidents', school.id] });
  const generate = () =>
    run('generate', async () => {
      const r = await api(`/schools/${school.id}/incidents/${inc.id}/report/draft`, { method: 'POST' });
      setAiNotice(r.aiStatus === 'succeeded' ? null : (AI_MESSAGES[r.aiStatus] ?? AI_MESSAGES.failed));
      qc.setQueryData(queryKey, r.incident);
      if (r.aiStatus === 'succeeded') setLoaded(null);
      await refresh();
    });
  const save = () =>
    run('save', async () => {
      const v = validate(incidentReportInputSchema, toPayload(form));
      setErrors(v.errors ?? {});
      if (!v.ok) return;
      const r = await api(`/schools/${school.id}/incidents/${inc.id}/report`, {
        method: 'PUT',
        body: v.data,
      });
      qc.setQueryData(queryKey, r);
      setLoaded(null);
      toast('Report saved. It is still a draft.');
      await refresh();
    });
  const sign = () =>
    run('sign', async () => {
      if (!attest) {
        setErrors({ attestation: 'Confirm the statement to sign.' });
        return;
      }
      const r = await api(`/schools/${school.id}/incidents/${inc.id}/report/sign`, {
        method: 'POST',
        body: { attestation: true },
      });
      qc.setQueryData(queryKey, r);
      setSigning(false);
      toast('Report signed');
      await refresh();
    });

  const setSection = (k, patch) =>
    setForm((f) => ({ ...f, sections: { ...f.sections, [k]: { ...f.sections[k], ...patch } } }));
  const toggleRef = (k, seq, on) =>
    setSection(k, {
      eventRefs: on
        ? [...form.sections[k].eventRefs, seq]
        : form.sections[k].eventRefs.filter((r) => r !== seq),
    });
  const ai = saved?.ai;

  return (
    <>
      {ai ? (
        <section
          aria-labelledby="ai-report-heading"
          className="rounded-lg border-2 border-dashed border-amber-700 bg-amber-50 p-4"
        >
          <div className="flex flex-wrap items-center gap-2">
            <Sparkles aria-hidden="true" className="size-5 text-amber-700" />
            <h2 id="ai-report-heading" className="text-h3 font-semibold">
              AI draft: not reviewed
            </h2>
            <Tag tone="amber">Draft only</Tag>
          </div>
          <p className="mt-1 text-body-sm text-text-muted">
            Generated by {saved.aiRun?.provider}
            {saved.aiRun?.model ? ` (${saved.aiRun.model})` : ''} with prompt {saved.aiRun?.promptVersion}{' '}
            from {ai.eventCount} timeline entries. Every sentence cites the entries it uses; check each one.
            It is not the record and families never see it.
          </p>
          <div className="mt-3 flex flex-col gap-3">
            {ai.sections.map((s) => (
              <div key={s.key}>
                <h3 className="font-semibold">{SECTION_TITLE[s.key]}</h3>
                <ul className="flex flex-col gap-1">
                  {s.sentences.map((x, i) => (
                    <li key={i}>
                      {x.text}{' '}
                      <span className="text-body-sm text-text-muted">({refsLabel(x.eventRefs)})</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            {ai.missingInformation.length ? (
              <div>
                <h3 className="font-semibold">Not recorded</h3>
                <ul className="list-disc pl-5">
                  {ai.missingInformation.map((m) => (
                    <li key={m}>{m}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {ai.reviewNotes.length ? (
              <ul className="list-disc pl-5 text-body-sm">
                {ai.reviewNotes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            ) : null}
          </div>
        </section>
      ) : null}
      {aiNotice ? (
        <InlineAlert tone="info" title="No AI draft">
          {aiNotice}
        </InlineAlert>
      ) : null}
      <Panel title="Report">
        <div className="flex flex-col gap-4">
          {error ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
          <p className="text-body-sm text-text-muted">
            Facts from the timeline only. Do not diagnose, describe how severe a reaction was or give medical
            advice.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Category" required>
              <Select
                value={form.category}
                onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
              >
                {INCIDENT_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {INCIDENT_CATEGORY_LABEL[c]}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField label="Location">
              <TextInput
                value={form.location}
                maxLength={200}
                onChange={(e) => setForm((f) => ({ ...f, location: e.target.value }))}
              />
            </FormField>
          </div>
          {INCIDENT_REPORT_SECTION_KEYS.map((k) => (
            <div key={k} className="flex flex-col gap-2 rounded-md border border-border p-3">
              <FormField label={SECTION_TITLE[k]} error={errors[`sections.${k}`]}>
                <TextArea
                  rows={3}
                  value={form.sections[k].text}
                  maxLength={4000}
                  onChange={(e) => setSection(k, { text: e.target.value })}
                />
              </FormField>
              <fieldset>
                <legend className="text-body-sm font-medium">
                  Timeline entries this section relies on ({form.sections[k].eventRefs.length})
                </legend>
                <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                  {inc.events.map((e) => (
                    <Checkbox
                      key={e.id}
                      label={`#${e.seq} ${clockTime(e.occurredAt, school.timezone)} ${EVENT_LABEL[e.type]}`}
                      checked={form.sections[k].eventRefs.includes(String(e.seq))}
                      onCheckedChange={(v) => toggleRef(k, String(e.seq), v === true)}
                    />
                  ))}
                </div>
              </fieldset>
            </div>
          ))}
          <fieldset className="flex flex-col gap-2">
            <legend className="font-semibold">Follow-ups for the school</legend>
            <p className="text-body-sm text-text-muted">
              Operational review questions only, never medical advice.
            </p>
            {form.followUps.map((f, i) => (
              <div key={i} className="flex flex-wrap items-end gap-2">
                <FormField label={`Follow-up ${i + 1} type`}>
                  <Select
                    value={f.category}
                    onChange={(e) =>
                      setForm((x) => ({
                        ...x,
                        followUps: x.followUps.map((o, j) =>
                          j === i ? { ...o, category: e.target.value } : o,
                        ),
                      }))
                    }
                  >
                    {INCIDENT_FOLLOW_UP_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {FOLLOW_UP_LABEL[c]}
                      </option>
                    ))}
                  </Select>
                </FormField>
                <FormField label={`Follow-up ${i + 1}`} className="min-w-64 flex-1">
                  <TextInput
                    value={f.text}
                    maxLength={1000}
                    onChange={(e) =>
                      setForm((x) => ({
                        ...x,
                        followUps: x.followUps.map((o, j) => (j === i ? { ...o, text: e.target.value } : o)),
                      }))
                    }
                  />
                </FormField>
                <IconButton
                  label={`Remove follow-up ${i + 1}`}
                  icon={X}
                  onClick={() => setForm((x) => ({ ...x, followUps: x.followUps.filter((_, j) => j !== i) }))}
                />
              </div>
            ))}
            <div>
              <Button
                size="sm"
                variant="tertiary"
                onClick={() =>
                  setForm((x) => ({
                    ...x,
                    followUps: [...x.followUps, { category: 'review_documentation', text: '' }],
                  }))
                }
              >
                Add a follow-up
              </Button>
            </div>
          </fieldset>
          <FormField label="Not recorded" hint="Facts the timeline does not contain, one per line.">
            <TextArea
              rows={3}
              value={form.missing}
              onChange={(e) => setForm((f) => ({ ...f, missing: e.target.value }))}
            />
          </FormField>
          <FormField
            label="Summary to share with the family (optional)"
            hint="Shown to the child’s family once you sign. Leave empty to share nothing; they are still told an incident was recorded."
            error={errors.familySummary}
          >
            <TextArea
              rows={4}
              value={form.familySummary}
              maxLength={2000}
              onChange={(e) => setForm((f) => ({ ...f, familySummary: e.target.value }))}
            />
          </FormField>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              icon={Sparkles}
              loading={busy === 'generate'}
              disabled={Boolean(busy)}
              onClick={generate}
            >
              {ai ? 'Draft again with AI' : 'Draft the report with AI'}
            </Button>
            <Button variant="secondary" loading={busy === 'save'} disabled={Boolean(busy)} onClick={save}>
              Save report
            </Button>
            {can('incident.review') ? (
              <Button disabled={Boolean(busy) || !canSign} onClick={() => setSigning(true)}>
                Sign report
              </Button>
            ) : null}
          </div>
          {ai ? (
            <p className="text-body-sm text-text-muted">Drafting again replaces the text in the editor.</p>
          ) : null}
          {!canSign ? (
            <p className="text-body-sm text-text-muted">
              {dirty ? 'Save your changes before signing.' : 'Write and save the report before signing.'}
            </p>
          ) : null}
        </div>
      </Panel>
      <ConfirmDialog
        open={signing}
        onOpenChange={setSigning}
        title="Sign this report?"
        confirmLabel="Sign"
        loading={busy === 'sign'}
        error={error}
        onConfirm={sign}
      >
        <p className="mb-3">
          A signed report is the official record. It cannot be changed afterwards; corrections are added as
          addenda.
          {form.familySummary.trim() ? ' The family summary is shared when you sign.' : ''}
        </p>
        <Checkbox
          label={INCIDENT_SIGN_ATTESTATION}
          checked={attest}
          onCheckedChange={(v) => setAttest(v === true)}
        />
        {errors.attestation ? <p className="mt-1 text-body-sm text-red-700">{errors.attestation}</p> : null}
      </ConfirmDialog>
    </>
  );
}

function SignedReport({ inc }) {
  const { school, can } = useSchool();
  const [converting, setConverting] = useState(/** @type {any} */ (null));
  const canTask = can('task.manage') && inc.status === 'signed';
  const r = inc.report;
  return (
    <Panel title="Signed report">
      <div className="flex flex-col gap-4">
        <p className="text-body-sm text-text-muted">
          Signed by {r.signedBy?.name} on {formatDateTime(r.signedAt, school.timezone)}. Covers timeline
          entries 1 to {r.eventCountAtSigning}. “{r.attestation}”
        </p>
        {r.sections.map((s) => (
          <section key={s.key}>
            <h3 className="font-semibold">{SECTION_TITLE[s.key]}</h3>
            <p className="whitespace-pre-wrap">{s.text}</p>
            {s.eventRefs.length ? (
              <p className="text-body-sm text-text-muted">{refsLabel(s.eventRefs)}</p>
            ) : null}
          </section>
        ))}
        {r.followUps.length ? (
          <section>
            <h3 className="font-semibold">Follow-ups</h3>
            <ul className="list-disc pl-5">
              {r.followUps.map((f, i) => (
                <li key={i}>
                  <span className="font-medium">{FOLLOW_UP_LABEL[f.category]}:</span> {f.text}
                  {canTask ? (
                    <Button
                      size="sm"
                      variant="tertiary"
                      className="ml-2"
                      onClick={() =>
                        setConverting({
                          title: `${FOLLOW_UP_LABEL[f.category]}: ${inc.reference}`.slice(0, 200),
                          description: f.text,
                          source: { kind: 'incident', refId: inc.id },
                        })
                      }
                    >
                      Create task<span className="sr-only"> for follow-up {i + 1}</span>
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {r.missingInformation.length ? (
          <section>
            <h3 className="font-semibold">Not recorded</h3>
            <ul className="list-disc pl-5">
              {r.missingInformation.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          </section>
        ) : null}
        <section>
          <h3 className="font-semibold">Shared with the family</h3>
          <p className="whitespace-pre-wrap">{r.familySummary || 'Nothing was shared beyond the notice.'}</p>
        </section>
      </div>
      {canTask ? (
        <TaskFormDrawer
          open={Boolean(converting)}
          onClose={() => setConverting(null)}
          initial={converting ?? undefined}
        />
      ) : null}
    </Panel>
  );
}

function Addenda({ inc, queryKey }) {
  const { school } = useSchool();
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [share, setShare] = useState(false);
  const [errors, setErrors] = useState(/** @type {Record<string,string>} */ ({}));
  const [error, setError] = useState(/** @type {any} */ (null));
  const [busy, setBusy] = useState(false);
  const add = async () => {
    const v = validate(incidentAddendumSchema, { text, shareWithFamily: share });
    setErrors(v.errors ?? {});
    if (!v.ok) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api(`/schools/${school.id}/incidents/${inc.id}/addenda`, {
        method: 'POST',
        body: v.data,
      });
      qc.setQueryData(queryKey, r);
      setText('');
      setShare(false);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title="Addenda">
      <div className="flex flex-col gap-3">
        {inc.addenda.length ? (
          <ol className="flex flex-col gap-2">
            {inc.addenda.map((a) => (
              <li key={a.id} className="border-l-4 border-border-strong pl-3">
                <p className="whitespace-pre-wrap">{a.text}</p>
                <p className="text-body-sm text-text-muted">
                  {a.author.name} · {formatDateTime(a.createdAt, school.timezone)}
                  {a.shareWithFamily ? ' · shared with the family' : ''}
                </p>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-text-muted">No addenda.</p>
        )}
        {inc.canReview ? (
          <>
            {error ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
            <FormField
              label="New addendum"
              error={errors.text}
              hint="Corrections and later facts. The signed report itself never changes."
            >
              <TextArea rows={3} value={text} maxLength={4000} onChange={(e) => setText(e.target.value)} />
            </FormField>
            <Checkbox
              label="Share this addendum with the family"
              checked={share}
              onCheckedChange={(v) => setShare(v === true)}
            />
            <div>
              <Button variant="secondary" loading={busy} onClick={add}>
                Add addendum
              </Button>
            </div>
          </>
        ) : null}
      </div>
    </Panel>
  );
}
