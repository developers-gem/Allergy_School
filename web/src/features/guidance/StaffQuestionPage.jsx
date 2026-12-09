import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useParams } from 'react-router-dom';
import { staffQuestionReviewSchema } from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { formatDateTime } from '../../lib/format.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Breadcrumbs,
  Button,
  Checkbox,
  FormField,
  InlineAlert,
  PageHeader,
  Panel,
  QueryState,
  Select,
  Skeleton,
  Tag,
  TextArea,
} from '../../components/ui/index.js';
import { AiFrame, AiUnavailable, QUESTION_STATUS, StatusTag, useAction } from '../operations/common.jsx';

/** One staff question: the cited AI draft (unreviewed), sending it to the nurse, and the nurse's review. */
export function StaffQuestionPage() {
  const { questionId } = useParams();
  const { school, base } = useSchool();
  const location = useLocation();
  const key = ['staff-questions', school.id, 'one', questionId];
  const q = useQuery({
    queryKey: key,
    queryFn: () => api(`/schools/${school.id}/staff-plan-questions/${questionId}`),
  });
  const aiStatus = /** @type {any} */ (location.state)?.aiStatus;
  return (
    <QueryState query={q} loading={<Skeleton className="h-64" />}>
      {(x) => (
        <>
          <PageHeader
            title={`Question about ${x.student.name}`}
            breadcrumbs={
              <Breadcrumbs
                items={[{ label: 'Plan assistant', to: `${base}/plan-assistant` }, { label: 'Question' }]}
              />
            }
          />
          <div className="flex flex-col gap-4">
            <Panel>
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusTag map={QUESTION_STATUS} value={x.status} />
                  <span className="text-body-sm text-text-muted">
                    Asked by {x.askedBy.name} · {formatDateTime(x.createdAt, school.timezone)} · plan version{' '}
                    {x.planVersionNumber ?? '—'}
                  </span>
                </div>
                <p className="whitespace-pre-wrap text-h3">{x.question}</p>
              </div>
            </Panel>
            {x.planChanged ? (
              <InlineAlert tone="warning" title="The plan has changed">
                This answer refers to an older plan version. Check the current plan.
              </InlineAlert>
            ) : null}
            {x.review ? <NurseAnswer review={x.review} status={x.status} /> : null}
            {x.draft ? (
              <AiFrame
                run={x.aiRun}
                timeZone={school.timezone}
                title="AI draft answer: not reviewed by the nurse"
                note="It quotes the plan, but it can be wrong. Rely on the plan itself or the nurse's answer."
              >
                <Answer answer={x.draft.answer} notInPlan={x.draft.notInPlan} citations={x.draft.citations} />
                {x.draft.reviewNotes.length ? (
                  <ul className="list-disc pl-5 text-body-sm">
                    {x.draft.reviewNotes.map((n) => (
                      <li key={n}>{n}</li>
                    ))}
                  </ul>
                ) : null}
              </AiFrame>
            ) : x.status === 'submitted' || aiStatus ? (
              <AiUnavailable status={x.aiRun?.status ?? aiStatus ?? 'failed'}>
                {x.status === 'submitted' ? 'Your question was sent to the nurse.' : ''}
              </AiUnavailable>
            ) : null}
            {x.can.submit ? <Submit question={x} queryKey={key} /> : null}
            {x.can.review ? <Review question={x} queryKey={key} /> : null}
          </div>
        </>
      )}
    </QueryState>
  );
}

function Answer({ answer, notInPlan, citations }) {
  return (
    <div className="flex flex-col gap-3">
      {notInPlan ? <Tag tone="amber">The plan does not cover this</Tag> : null}
      <p className="whitespace-pre-wrap">{answer}</p>
      {citations.length ? (
        <section>
          <h4 className="font-semibold">From the approved plan</h4>
          <ol className="flex flex-col gap-2">
            {citations.map((c, i) => (
              <li key={c.pid}>
                <blockquote className="border-l-4 border-navy-600 pl-3 whitespace-pre-wrap">
                  <span className="sr-only">Citation {i + 1}: </span>
                  {c.text}
                </blockquote>
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </div>
  );
}

function NurseAnswer({ review, status }) {
  const { school } = useSchool();
  return (
    <Panel title={status === 'approved' ? 'The nurse’s answer' : 'The nurse did not answer'}>
      <div className="flex flex-col gap-3">
        <p className="text-body-sm text-text-muted">
          {review.reviewedBy ?? 'The nurse'} · {formatDateTime(review.reviewedAt, school.timezone)}
        </p>
        {status === 'approved' ? (
          <Answer answer={review.answer} notInPlan={review.notInPlan} citations={review.citations} />
        ) : null}
        {review.note ? <p className="whitespace-pre-wrap">{review.note}</p> : null}
      </div>
    </Panel>
  );
}

function Submit({ question, queryKey }) {
  const { school } = useSchool();
  const qc = useQueryClient();
  const { run, busy, error } = useAction();
  const submit = async () => {
    const out = await run(
      null,
      null,
      () => api(`/schools/${school.id}/staff-plan-questions/${question.id}/submit`, { method: 'POST' }),
      'Sent to the nurse',
    );
    if (!out) return;
    qc.setQueryData(queryKey, out);
    await qc.invalidateQueries({ queryKey: ['staff-questions', school.id] });
  };
  return (
    <Panel>
      <div className="flex flex-col gap-2">
        <p>Only you can see this draft. Send it to the nurse to get a checked answer.</p>
        {error ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
        <div>
          <Button variant="secondary" loading={busy} onClick={submit}>
            Ask the nurse to review
          </Button>
        </div>
      </div>
    </Panel>
  );
}

function Review({ question, queryKey }) {
  const { school } = useSchool();
  const qc = useQueryClient();
  const [decision, setDecision] = useState('approve');
  const [answer, setAnswer] = useState(question.draft?.answer ?? '');
  const [notInPlan, setNotInPlan] = useState(question.draft?.notInPlan ?? false);
  const [cited, setCited] = useState(
    /** @type {Set<string>} */ (new Set((question.draft?.citations ?? []).map((c) => c.pid))),
  );
  const [note, setNote] = useState('');
  const { run, busy, errors, error } = useAction();
  const paragraphs = (question.plan?.sections ?? []).flatMap((s) => s.paragraphs);
  const save = async () => {
    const out = await run(
      staffQuestionReviewSchema,
      {
        decision,
        answer: decision === 'approve' ? answer : '',
        citations:
          decision === 'approve' && !notInPlan
            ? paragraphs.map((p) => p.pid).filter((p) => cited.has(p))
            : [],
        notInPlan: decision === 'approve' && notInPlan,
        note,
      },
      (body) =>
        api(`/schools/${school.id}/staff-plan-questions/${question.id}/review`, { method: 'POST', body }),
      decision === 'approve' ? 'Answer sent' : 'Question closed',
    );
    if (!out) return;
    qc.setQueryData(queryKey, out);
    await qc.invalidateQueries({ queryKey: ['staff-questions', school.id] });
  };
  return (
    <Panel title="Your review">
      <div className="flex flex-col gap-4">
        {error && !Object.keys(errors).length ? (
          <InlineAlert tone="danger">{error.message}</InlineAlert>
        ) : null}
        <FormField label="Decision">
          <Select value={decision} onChange={(e) => setDecision(e.target.value)}>
            <option value="approve">Answer the question</option>
            <option value="reject">Do not answer here</option>
          </Select>
        </FormField>
        {decision === 'approve' ? (
          <>
            <FormField label="Answer" required error={errors.answer}>
              <TextArea
                rows={5}
                value={answer}
                maxLength={6000}
                onChange={(e) => setAnswer(e.target.value)}
              />
            </FormField>
            <Checkbox
              label="The plan does not cover this question"
              checked={notInPlan}
              onCheckedChange={setNotInPlan}
            />
            {!notInPlan ? (
              <fieldset className="flex flex-col gap-2">
                <legend className="font-medium">Plan paragraphs this answer relies on</legend>
                {errors.citations ? <InlineAlert tone="danger">{errors.citations}</InlineAlert> : null}
                {paragraphs.map((p) => (
                  <Checkbox
                    key={p.pid}
                    label={p.text}
                    checked={cited.has(p.pid)}
                    onCheckedChange={(v) =>
                      setCited((s) => {
                        const n = new Set(s);
                        if (v) n.add(p.pid);
                        else n.delete(p.pid);
                        return n;
                      })
                    }
                  />
                ))}
              </fieldset>
            ) : null}
          </>
        ) : null}
        <FormField
          label={decision === 'approve' ? 'Note for the asker (optional)' : 'Why not here?'}
          required={decision === 'reject'}
          error={errors.note}
        >
          <TextArea rows={2} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
        </FormField>
        <div>
          <Button loading={busy} onClick={save}>
            {decision === 'approve' ? 'Send answer' : 'Close question'}
          </Button>
        </div>
      </div>
    </Panel>
  );
}
