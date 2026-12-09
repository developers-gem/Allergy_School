import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Ambulance,
  Handshake,
  Phone,
  PhoneCall,
  StickyNote,
  Stethoscope,
  Syringe,
  WifiOff,
} from 'lucide-react';
import { ApiError, api } from '../../lib/api.js';
import { useOnline } from '../../lib/online.js';
import { personName } from '../../lib/format.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Breadcrumbs,
  Button,
  ConfirmDialog,
  ErrorState,
  FormField,
  InlineAlert,
  Skeleton,
  TextArea,
  TextInput,
  cx,
} from '../../components/ui/index.js';
import { EVENT_LABEL, clockTime, eventSummary } from './labels.js';
import { flushQueue, newPending } from './queue.js';

/** The big buttons. Steps with details open a short form; the others record with one tap. */
const STEPS = [
  { type: 'epinephrine_given', label: 'Epinephrine given', icon: Syringe, form: 'device', danger: true },
  { type: 'emergency_services_called', label: 'Emergency services called', icon: Ambulance },
  { type: 'family_contacted', label: 'Family contacted', icon: PhoneCall },
  { type: 'nurse_arrived', label: 'Nurse arrived', icon: Stethoscope },
  { type: 'handover', label: 'Handed over', icon: Handshake, form: 'to' },
  { type: 'note', label: 'Add a note', icon: StickyNote, form: 'text' },
];

/**
 * Emergency mode: the child's approved plan as a checklist, large buttons to record what was done,
 * contacts and the live timeline. No AI is involved anywhere on this screen.
 */
export function EmergencyPage() {
  const { incidentId = '' } = useParams();
  const { school, base } = useSchool();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const online = useOnline();
  const key = ['incidents', school.id, 'emergency', incidentId];
  const q = useQuery({
    queryKey: key,
    queryFn: () => api(`/schools/${school.id}/incidents/${incidentId}/emergency`),
    refetchInterval: (query) => (query.state.data?.incident.status === 'active' ? 5000 : false),
  });
  const [pending, setPending] = useState(/** @type {import('./queue.js').Pending[]} */ ([]));
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  const [failure, setFailure] = useState(/** @type {any} */ (null));
  const [form, setForm] = useState(/** @type {null | (typeof STEPS)[number]} */ (null));
  const [detail, setDetail] = useState('');
  const [detailError, setDetailError] = useState('');
  const [ending, setEnding] = useState(false);
  const [endText, setEndText] = useState('');
  const [endBusy, setEndBusy] = useState(false);
  const [endError, setEndError] = useState(/** @type {any} */ (null));
  const [ticked, setTicked] = useState(/** @type {string[]} */ ([]));
  const flushing = useRef(false);

  const send = useCallback(
    async (body) => {
      try {
        return await api(`/schools/${school.id}/incidents/${incidentId}/events`, { method: 'POST', body });
      } catch (err) {
        // This device's clock disagrees with the server: record it at the server's time instead,
        // noting when it was tapped here.
        const bad = /** @type {any} */ (err)?.details?.some?.((d) => d.path === 'occurredAt');
        if (!bad || !body.occurredAt) throw err;
        const { occurredAt, ...rest } = body;
        const note = `Tapped at ${clockTime(occurredAt, school.timezone)} on this device.`;
        return api(`/schools/${school.id}/incidents/${incidentId}/events`, {
          method: 'POST',
          body: { ...rest, text: rest.text ? `${rest.text} (${note})` : note },
        });
      }
    },
    [school.id, school.timezone, incidentId],
  );

  const flush = useCallback(async () => {
    if (flushing.current || !pendingRef.current.length) return;
    flushing.current = true;
    try {
      const batch = pendingRef.current;
      const result = await flushQueue(batch, send);
      setPending((now) => [
        ...result.pending,
        ...now.filter((p) => !batch.some((b) => b.clientEventId === p.clientEventId)),
      ]);
      if (result.failed.length) setFailure(result.failed[0].error);
      await qc.invalidateQueries({ queryKey: ['incidents', school.id] });
    } finally {
      flushing.current = false;
    }
  }, [send, qc, school.id]);

  // Retry waiting steps when the connection returns, and every few seconds meanwhile.
  useEffect(() => {
    if (!pending.length) return undefined;
    const t = setInterval(flush, 4000);
    return () => clearInterval(t);
  }, [pending.length, flush]);
  useEffect(() => {
    if (online) flush();
  }, [online, flush]);
  // Waiting steps live in this page's memory only (never on the device), so warn before the page is
  // closed or reloaded while any are unsent.
  useEffect(() => {
    if (!pending.length) return undefined;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [pending.length]);

  const record = (body) => {
    setFailure(null);
    const item = newPending(body);
    pendingRef.current = [...pendingRef.current, item];
    setPending(pendingRef.current);
    flush();
  };

  // Offline with nothing loaded: the query is paused (or failed without a server answer).
  const offlineNoData =
    (q.isPending && q.fetchStatus === 'paused') || (q.isError && !(q.error instanceof ApiError));
  if (q.isPending && !offlineNoData) return <Skeleton className="h-96" />;
  if (offlineNoData)
    // Opened without a connection: the plan was not loaded in this online session, so it is not shown.
    return (
      <>
        <Breadcrumbs items={[{ label: 'Incidents', to: `${base}/incidents` }, { label: 'Emergency' }]} />
        <div
          role="alert"
          className="flex items-start gap-3 rounded-lg border-2 border-red-700 bg-red-50 p-4 text-red-700"
        >
          <WifiOff aria-hidden="true" className="mt-0.5 size-6 shrink-0" />
          <div className="flex flex-col gap-2">
            <p className="font-semibold">
              You are offline and this emergency plan has not been loaded on this screen. Use the printed plan
              or contact the school nurse, and call emergency services if needed.
            </p>
            <div>
              <Button variant="secondary" onClick={() => q.refetch()}>
                Try again
              </Button>
            </div>
          </div>
        </div>
      </>
    );
  if (q.isError)
    return (
      <>
        <Breadcrumbs items={[{ label: 'Incidents', to: `${base}/incidents` }, { label: 'Emergency' }]} />
        <ErrorState
          title={
            /** @type {any} */ (q.error).status === 404 ? 'Emergency not found' : 'This could not be loaded'
          }
          error={q.error}
        />
      </>
    );
  const { incident: inc, plan, access, allergies, contacts } = q.data;
  const active = inc.status === 'active';
  const student = inc.student;
  const doneAt = (type) =>
    inc.events.filter((e) => e.type === type).map((e) => clockTime(e.occurredAt, school.timezone));
  const loadedAt = clockTime(new Date(q.dataUpdatedAt), school.timezone);

  const openStep = (step) => {
    if (!step.form) return record({ type: step.type });
    setDetail('');
    setDetailError('');
    setForm(step);
    return undefined;
  };
  const confirmStep = () => {
    if (!form) return;
    if ((form.form === 'to' || form.form === 'text') && !detail.trim()) {
      setDetailError(form.form === 'to' ? 'Say who took over.' : 'Write the note.');
      return;
    }
    record({ type: form.type, [form.form]: detail.trim() });
    setForm(null);
  };
  const end = async () => {
    setEndBusy(true);
    setEndError(null);
    try {
      await flush();
      await api(`/schools/${school.id}/incidents/${incidentId}/end`, {
        method: 'POST',
        body: { text: endText.trim() },
      });
      await qc.invalidateQueries({ queryKey: ['incidents', school.id] });
      navigate(`${base}/incidents/${incidentId}`);
    } catch (e) {
      setEndError(e);
      setEndBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <Breadcrumbs items={[{ label: 'Incidents', to: `${base}/incidents` }, { label: inc.reference }]} />
      <header className="flex flex-col gap-2 rounded-lg bg-navy-950 p-5 text-white">
        <p className="text-label font-semibold tracking-[0.06em] uppercase">
          {active ? 'Emergency mode' : 'Emergency mode ended'}
        </p>
        <h1 className="text-display font-semibold">{student ? personName(student) : 'Student'}</h1>
        <p>
          {inc.reference} · started {clockTime(inc.startedAt, school.timezone)} by {inc.startedBy.name}
          {inc.location ? ` · ${inc.location}` : ''}
        </p>
      </header>

      {!online ? (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-lg border-2 border-red-700 bg-red-50 p-4 text-red-700"
        >
          <WifiOff aria-hidden="true" className="mt-0.5 size-6 shrink-0" />
          <p className="font-semibold">
            You are offline. This plan was loaded at {loadedAt} and may be out of date. Use the printed plan
            or contact the school nurse. Steps you record are kept on this screen and sent when you are back
            online.
          </p>
        </div>
      ) : null}
      {pending.length ? (
        <p role="status" className="rounded-md bg-amber-50 p-3 font-semibold text-amber-700">
          {pending.length} step{pending.length === 1 ? '' : 's'} waiting to be sent. Keep this screen open.
        </p>
      ) : null}
      {failure ? (
        <InlineAlert tone="danger" title="A step was not recorded">
          {failure.message}
        </InlineAlert>
      ) : null}

      {active ? (
        <section aria-labelledby="record-heading" className="flex flex-col gap-3">
          <h2 id="record-heading" className="text-h2 font-semibold">
            Record what was done
          </h2>
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {STEPS.map((step) => {
              const times = doneAt(step.type);
              return (
                <li key={step.type}>
                  <button
                    type="button"
                    onClick={() => openStep(step)}
                    className={cx(
                      'flex min-h-20 w-full items-center gap-3 rounded-lg px-4 py-3 text-left text-[1.125rem] font-semibold text-white focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-navy-600',
                      step.danger ? 'bg-red-700 hover:bg-[#912018]' : 'bg-navy-800 hover:bg-navy-950',
                    )}
                  >
                    <step.icon aria-hidden="true" className="size-7 shrink-0" />
                    <span className="flex flex-col">
                      {step.label}
                      {times.length ? (
                        <span className="text-body-sm font-normal">Recorded at {times.join(', ')}</span>
                      ) : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <div>
            <Button variant="secondary" size="lg" onClick={() => setEnding(true)}>
              End emergency mode
            </Button>
          </div>
        </section>
      ) : (
        <InlineAlert tone="info" title="This emergency has ended">
          <Link className="font-semibold underline" to={`${base}/incidents/${inc.id}`}>
            Open the incident record
          </Link>
        </InlineAlert>
      )}

      <div className="grid gap-4 xl:grid-cols-[3fr_2fr]">
        <section
          aria-labelledby="plan-heading"
          className="rounded-lg border-2 border-navy-800 bg-surface p-4"
        >
          <h2 id="plan-heading" className="text-h2 font-semibold">
            Approved emergency plan
          </h2>
          {plan ? (
            <>
              <p className="text-body-sm text-text-muted">
                Version {plan.versionNumber}, loaded at {loadedAt}.
                {access === 'emergency' ? ' Shown to you because this emergency is active.' : ''} Tick steps
                as you go; ticks are for you only. Use the buttons to record what was done.
              </p>
              <div className="mt-3 flex flex-col gap-4">
                {plan.sections.map((s) => (
                  <section key={s.key} aria-labelledby={`plan-${s.key}`}>
                    <h3 id={`plan-${s.key}`} className="text-h3 font-semibold">
                      {s.title}
                    </h3>
                    <ol className="mt-2 flex flex-col gap-2">
                      {s.paragraphs.map((p) => {
                        const on = ticked.includes(p.pid);
                        return (
                          <li key={p.pid}>
                            <label
                              className={cx(
                                'flex cursor-pointer items-start gap-3 rounded-md border p-3 text-[1.0625rem]',
                                on ? 'border-teal-700 bg-teal-50' : 'border-border-strong',
                              )}
                            >
                              <input
                                type="checkbox"
                                className="mt-1 size-5 shrink-0 accent-teal-700"
                                checked={on}
                                onChange={(e) =>
                                  setTicked((t) =>
                                    e.target.checked ? [...t, p.pid] : t.filter((x) => x !== p.pid),
                                  )
                                }
                              />
                              <span className="whitespace-pre-wrap">{p.text}</span>
                            </label>
                          </li>
                        );
                      })}
                    </ol>
                  </section>
                ))}
              </div>
            </>
          ) : access === 'none' ? (
            <p className="mt-2">The plan is shown to responders only while the emergency is active.</p>
          ) : (
            <p className="mt-2 font-semibold text-red-700">
              There is no approved emergency plan for this child. Follow your school’s emergency procedure and
              call the school nurse.
            </p>
          )}
        </section>

        <div className="flex flex-col gap-4">
          {access !== 'none' ? (
            <section
              aria-labelledby="facts-heading"
              className="rounded-lg border border-border bg-surface p-4"
            >
              <h2 id="facts-heading" className="text-h2 font-semibold">
                Allergies and contacts
              </h2>
              <p className="mt-2">
                <span className="font-semibold">Verified allergies: </span>
                {allergies.length ? allergies.map((a) => a.allergen).join(', ') : 'none on record'}
              </p>
              {contacts.length ? (
                <ul className="mt-3 flex flex-col gap-2">
                  {contacts.map((c) => (
                    <li key={`${c.name}-${c.phone}`}>
                      <a
                        href={`tel:${c.phone.replace(/[^\d+]/g, '')}`}
                        className="flex items-center gap-2 rounded-md border border-border-strong p-3 font-semibold text-navy-800 hover:bg-navy-100"
                      >
                        <Phone aria-hidden="true" className="size-5" />
                        <span>
                          Call {c.name}
                          {c.relationship ? ` (${c.relationship})` : ''}: {c.phone}
                        </span>
                      </a>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-text-muted">No emergency contacts on record.</p>
              )}
            </section>
          ) : null}
          <section
            aria-labelledby="timeline-heading"
            className="rounded-lg border border-border bg-surface p-4"
          >
            <h2 id="timeline-heading" className="text-h2 font-semibold">
              Timeline
            </h2>
            <ol aria-live="polite" className="mt-2 flex flex-col gap-2">
              {inc.events.map((e) => (
                <li key={e.id} className="border-l-4 border-navy-600 pl-3">
                  <p className="font-semibold">
                    <span className="font-mono">{clockTime(e.occurredAt, school.timezone)}</span>{' '}
                    {eventSummary(e)}
                  </p>
                  {e.text ? <p className="whitespace-pre-wrap">{e.text}</p> : null}
                  <p className="text-body-sm text-text-muted">
                    Entry {e.seq} · {e.recordedBy.name}
                  </p>
                </li>
              ))}
              {pending.map((p) => (
                <li key={p.clientEventId} className="border-l-4 border-amber-700 pl-3">
                  <p className="font-semibold">
                    <span className="font-mono">{clockTime(p.tappedAt, school.timezone)}</span>{' '}
                    {EVENT_LABEL[p.body.type]} (waiting to be sent)
                  </p>
                </li>
              ))}
            </ol>
          </section>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(form)}
        onOpenChange={(o) => (o ? null : setForm(null))}
        title={form?.label ?? ''}
        confirmLabel="Record now"
        tone={form?.danger ? 'danger' : 'primary'}
        onConfirm={confirmStep}
      >
        {form?.form === 'device' ? (
          <FormField label="Device or product (optional)" hint="As written on the device.">
            <TextInput value={detail} maxLength={120} onChange={(e) => setDetail(e.target.value)} />
          </FormField>
        ) : null}
        {form?.form === 'to' ? (
          <FormField
            label="Who took over"
            required
            error={detailError}
            hint="For example: paramedics, school nurse."
          >
            <TextInput value={detail} maxLength={160} onChange={(e) => setDetail(e.target.value)} />
          </FormField>
        ) : null}
        {form?.form === 'text' ? (
          <FormField label="Note" required error={detailError}>
            <TextArea rows={4} value={detail} maxLength={2000} onChange={(e) => setDetail(e.target.value)} />
          </FormField>
        ) : null}
        <p className="mt-2 text-body-sm text-text-muted">It is recorded with the current time.</p>
      </ConfirmDialog>
      <ConfirmDialog
        open={ending}
        onOpenChange={setEnding}
        title="End emergency mode?"
        confirmLabel="End emergency mode"
        loading={endBusy}
        error={endError}
        onConfirm={end}
      >
        <p className="mb-3">
          The nurse is asked to write the report and the family is told that an incident was recorded.
        </p>
        <FormField label="How it ended (optional)" hint="For example: paramedics took over.">
          <TextArea rows={3} value={endText} maxLength={1000} onChange={(e) => setEndText(e.target.value)} />
        </FormField>
      </ConfirmDialog>
    </div>
  );
}
