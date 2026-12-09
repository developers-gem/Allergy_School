import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Sparkles } from 'lucide-react';
import { planAnswerSchema, planQuestionCloseSchema } from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { formatDateTime, personName } from '../../lib/format.js';
import { serverFieldErrors, validate } from '../../lib/forms.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Breadcrumbs,
  Button,
  Checkbox,
  ConfirmDialog,
  ErrorState,
  FormField,
  InlineAlert,
  PageHeader,
  Panel,
  Skeleton,
  Tag,
  TextArea,
  cx,
  useToast,
} from '../../components/ui/index.js';
import { QUESTION_STATUS } from './PlanQuestionsPage.jsx';

const AI_MESSAGES = {
  disabled: 'AI help is turned off for this school. Write the answer from the plan yourself.',
  failed: 'The AI service did not respond. Write the answer yourself or try again later.',
  refused: 'The AI service declined this question. Write the answer yourself.',
  rejected_validation:
    'The AI draft did not pass our checks (for example, it cited text that is not in the plan) and was discarded. Write the answer yourself.',
};

/**
 * Answer a family's question from the approved plan. The AI suggestion (optional) appears in a
 * marked frame; the nurse writes or edits the answer, ticks the paragraphs it relies on, saves,
 * and releases. Only the released answer ever reaches the family.
 */
export function PlanQuestionPage() {
  const { questionId = '' } = useParams();
  const { school, base, can } = useSchool();
  const qc = useQueryClient();
  const toast = useToast();
  const key = ['plan-questions', school.id, 'one', questionId];
  const q = useQuery({
    queryKey: key,
    queryFn: () => api(`/schools/${school.id}/plan-questions/${questionId}`),
  });
  const [text, setText] = useState('');
  const [citations, setCitations] = useState(/** @type {string[]} */ ([]));
  const [notInPlan, setNotInPlan] = useState(false);
  const [loadedFrom, setLoadedFrom] = useState(/** @type {string|null} */ (null));
  const [errors, setErrors] = useState(/** @type {Record<string,string>} */ ({}));
  const [error, setError] = useState(/** @type {any} */ (null));
  const [busy, setBusy] = useState(/** @type {string|null} */ (null));
  const [aiNotice, setAiNotice] = useState(/** @type {string|null} */ (null));
  const [closing, setClosing] = useState(false);
  const [reason, setReason] = useState('');

  // Load the saved draft into the editor once (and again after an AI draft replaces it).
  const draftStamp = q.data?.draft
    ? `${q.data.draft.editedAt ?? ''}|${q.data.draft.aiRun?.completedAt ?? ''}`
    : 'none';
  useEffect(() => {
    if (!q.data || loadedFrom === draftStamp) return;
    setText(q.data.draft?.text ?? '');
    setCitations(q.data.draft?.citations ?? []);
    setNotInPlan(q.data.draft?.notInPlan ?? false);
    setLoadedFrom(draftStamp);
  }, [q.data, draftStamp, loadedFrom]);

  if (q.isPending) return <Skeleton className="h-96" />;
  if (q.isError)
    return (
      <>
        <Breadcrumbs
          items={[{ label: 'Plan questions', to: `${base}/plan-questions` }, { label: 'Question' }]}
        />
        <ErrorState
          title={
            /** @type {any} */ (q.error).status === 404 ? 'Question not found' : 'This could not be loaded'
          }
          error={q.error}
        />
      </>
    );
  const d = q.data;
  const open = d.status === 'submitted' || d.status === 'drafted';
  const saved = d.draft;
  const dirty =
    !saved ||
    saved.text !== text ||
    saved.notInPlan !== notInPlan ||
    JSON.stringify([...saved.citations].sort()) !== JSON.stringify([...citations].sort());
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ['plan-questions', school.id] });
  };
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

  const generate = () =>
    run('generate', async () => {
      const r = await api(`/schools/${school.id}/plan-questions/${questionId}/draft`, { method: 'POST' });
      setAiNotice(r.aiStatus === 'succeeded' ? null : (AI_MESSAGES[r.aiStatus] ?? AI_MESSAGES.failed));
      qc.setQueryData(key, r.question);
      if (r.aiStatus === 'succeeded') setLoadedFrom(null);
      await refresh();
    });
  const save = () =>
    run('save', async () => {
      const v = validate(planAnswerSchema, { text, citations: notInPlan ? [] : citations, notInPlan });
      setErrors(v.errors ?? {});
      if (!v.ok) return;
      const r = await api(`/schools/${school.id}/plan-questions/${questionId}/draft`, {
        method: 'PUT',
        body: v.data,
      });
      qc.setQueryData(key, r);
      setLoadedFrom(null);
      toast('Answer saved. It has not been sent.');
      await refresh();
    });
  const release = () =>
    run('release', async () => {
      const r = await api(`/schools/${school.id}/plan-questions/${questionId}/release`, { method: 'POST' });
      qc.setQueryData(key, r);
      toast('Answer released to the family');
      await refresh();
    });
  const close = () =>
    run('close', async () => {
      const v = validate(planQuestionCloseSchema, { reason });
      setErrors(v.errors ?? {});
      if (!v.ok) return;
      const r = await api(`/schools/${school.id}/plan-questions/${questionId}/close`, {
        method: 'POST',
        body: v.data,
      });
      qc.setQueryData(key, r);
      setClosing(false);
      toast('Question closed');
      await refresh();
    });

  const toggleCitation = (pid, on) => setCitations((c) => (on ? [...c, pid] : c.filter((x) => x !== pid)));
  const st = QUESTION_STATUS[d.status];

  return (
    <>
      <PageHeader
        breadcrumbs={
          <Breadcrumbs
            items={[
              { label: 'Plan questions', to: `${base}/plan-questions` },
              { label: d.student ? personName(d.student) : 'Question' },
            ]}
          />
        }
        title={`Question about ${d.student ? personName(d.student) : 'a student'}`}
        description={`Asked by ${d.askedBy.name} · ${formatDateTime(d.createdAt, school.timezone)}`}
        actions={<Tag tone={/** @type {any} */ (st.tone)}>{st.label}</Tag>}
      />
      <Panel title="The family asked">
        <blockquote className="border-l-4 border-border-strong pl-3 whitespace-pre-wrap" lang={d.language}>
          {d.question}
        </blockquote>
        {d.language !== 'en' ? (
          <p className="mt-2 text-body-sm text-text-muted">Answer language requested: {d.language}</p>
        ) : null}
      </Panel>

      {d.answer ? (
        <Panel title="Released answer">
          <p className="whitespace-pre-wrap">{d.answer.text}</p>
          <p className="mt-2 text-body-sm text-text-muted">
            Released {formatDateTime(d.answer.releasedAt, school.timezone)}
            {d.answer.notInPlan ? ' · Marked as not covered by the plan' : ''}
          </p>
          {d.answer.citations.length ? (
            <ul className="mt-3 flex flex-col gap-1 text-body-sm">
              {d.answer.citations.map((c) => (
                <li key={c.pid} className="border-l-2 border-teal-700 pl-2">
                  {c.text}
                </li>
              ))}
            </ul>
          ) : null}
        </Panel>
      ) : null}
      {d.status === 'closed' ? (
        <InlineAlert tone="info" title="Closed without a written answer">
          {d.closedReason}
        </InlineAlert>
      ) : null}

      {open ? (
        <div className="grid gap-4 xl:grid-cols-2">
          <Panel title="Approved plan">
            {d.plan ? (
              <>
                <p className="mb-3 text-body-sm text-text-muted">
                  Version {d.plan.versionNumber}. Tick the paragraphs your answer relies on; the family sees
                  them quoted under the answer.
                </p>
                {d.planChanged ? (
                  <InlineAlert tone="warning" title="The plan changed">
                    A newer plan was approved after this answer was saved. Check the answer and citations,
                    then save again.
                  </InlineAlert>
                ) : null}
                <div className="flex flex-col gap-4">
                  {d.plan.sections.map((s) => (
                    <section key={s.key} className="flex flex-col gap-2">
                      <h3 className="text-label font-semibold tracking-[0.04em] uppercase">{s.title}</h3>
                      {s.paragraphs.map((p) => (
                        <div
                          key={p.pid}
                          className={cx(
                            'rounded-md border p-3',
                            citations.includes(p.pid) && !notInPlan
                              ? 'border-teal-700 bg-teal-50'
                              : 'border-border',
                          )}
                        >
                          <p className="mb-2 whitespace-pre-wrap">{p.text}</p>
                          <Checkbox
                            label={
                              <>
                                Cite this paragraph<span className="sr-only">: {p.text.slice(0, 60)}</span>
                              </>
                            }
                            checked={citations.includes(p.pid)}
                            disabled={notInPlan}
                            onCheckedChange={(v) => toggleCitation(p.pid, v === true)}
                          />
                        </div>
                      ))}
                    </section>
                  ))}
                </div>
              </>
            ) : (
              <InlineAlert tone="warning">
                This student no longer has an approved plan. Close the question or message the family.
              </InlineAlert>
            )}
          </Panel>
          <div className="flex flex-col gap-4">
            {saved?.ai ? (
              <section
                aria-labelledby="ai-answer-heading"
                className="rounded-lg border-2 border-dashed border-amber-700 bg-amber-50 p-4"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Sparkles aria-hidden="true" className="size-5 text-amber-700" />
                  <h3 id="ai-answer-heading" className="font-semibold">
                    AI suggestion: not reviewed
                  </h3>
                  <Tag tone="amber">Draft only</Tag>
                </div>
                <p className="mt-1 text-body-sm text-text-muted">
                  Generated by {saved.aiRun?.provider}
                  {saved.aiRun?.model ? ` (${saved.aiRun.model})` : ''} with prompt{' '}
                  {saved.aiRun?.promptVersion}. It may only use the plan, but check every word. The family
                  never sees this suggestion.
                </p>
                <p className="mt-3 whitespace-pre-wrap">{saved.ai.answer}</p>
                <p className="mt-2 text-body-sm">
                  {saved.ai.notInPlan
                    ? 'The suggestion says the plan does not cover this.'
                    : `Cites ${saved.ai.citations.length} paragraph${saved.ai.citations.length === 1 ? '' : 's'}.`}
                </p>
                {saved.ai.reviewNotes.length ? (
                  <ul className="mt-2 list-disc pl-5 text-body-sm">
                    {saved.ai.reviewNotes.map((n) => (
                      <li key={n}>{n}</li>
                    ))}
                  </ul>
                ) : null}
              </section>
            ) : null}
            {aiNotice ? (
              <InlineAlert tone="info" title="No AI suggestion">
                {aiNotice}
              </InlineAlert>
            ) : null}
            <Panel title="Your answer">
              <div className="flex flex-col gap-4">
                {error ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
                <FormField
                  label="Answer to the family"
                  required
                  error={errors.text}
                  hint="Use plain language. Do not add advice that is not in the plan; never assess severity."
                >
                  <TextArea
                    rows={8}
                    value={text}
                    maxLength={6000}
                    onChange={(e) => setText(e.target.value)}
                  />
                </FormField>
                <Checkbox
                  label="The plan does not cover this question"
                  description="The family is told the plan does not answer it. No paragraphs are cited."
                  checked={notInPlan}
                  onCheckedChange={(v) => setNotInPlan(v === true)}
                />
                {errors.citations ? <p className="text-body-sm text-red-700">{errors.citations}</p> : null}
                <p className="text-body-sm text-text-muted">
                  {notInPlan
                    ? 'No citations.'
                    : `${citations.length} paragraph${citations.length === 1 ? '' : 's'} cited.`}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    icon={Sparkles}
                    loading={busy === 'generate'}
                    disabled={Boolean(busy) || !d.plan}
                    onClick={generate}
                  >
                    {saved?.ai ? 'Ask AI again' : 'Suggest an answer with AI'}
                  </Button>
                  <Button
                    variant="secondary"
                    loading={busy === 'save'}
                    disabled={Boolean(busy) || !d.plan}
                    onClick={save}
                  >
                    Save answer
                  </Button>
                  {can('planQuestion.release') ? (
                    <Button
                      loading={busy === 'release'}
                      disabled={Boolean(busy) || !saved?.text || dirty || d.planChanged}
                      onClick={release}
                    >
                      Release to family
                    </Button>
                  ) : null}
                  <Button variant="tertiary" disabled={Boolean(busy)} onClick={() => setClosing(true)}>
                    Close without answer
                  </Button>
                </div>
                {dirty && saved?.text ? (
                  <p className="text-body-sm text-text-muted">Save your changes before releasing.</p>
                ) : null}
                {!saved?.text ? (
                  <p className="text-body-sm text-text-muted">Save an answer before releasing it.</p>
                ) : null}
              </div>
            </Panel>
          </div>
        </div>
      ) : null}
      <ConfirmDialog
        open={closing}
        onOpenChange={setClosing}
        title="Close this question?"
        confirmLabel="Close question"
        loading={busy === 'close'}
        error={error}
        onConfirm={close}
      >
        <p className="mb-3">The family sees that the question was closed, with your reason.</p>
        <FormField label="Reason shown to the family" required error={errors.reason}>
          <TextArea value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
        </FormField>
      </ConfirmDialog>
    </>
  );
}
