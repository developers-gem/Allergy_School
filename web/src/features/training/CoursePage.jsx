import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Breadcrumbs,
  Button,
  ErrorState,
  InlineAlert,
  PageHeader,
  Panel,
  Skeleton,
  cx,
} from '../../components/ui/index.js';
import { CATEGORY_LABEL, dayLabel } from './labels.jsx';

/**
 * A course for a learner: the module text, then the quiz. Answers are scored on the server; the
 * page never receives the correct options, and a result says only the score and whether it passed.
 */
export function CoursePage() {
  const { courseId = '' } = useParams();
  const { school, base } = useSchool();
  const qc = useQueryClient();
  const course = useQuery({
    queryKey: ['training', school.id, 'course', courseId],
    queryFn: () => api(`/schools/${school.id}/training/courses/${courseId}`),
  });
  const [answers, setAnswers] = useState(/** @type {Record<string, string[]>} */ ({}));
  const [result, setResult] = useState(/** @type {any} */ (null));
  const [error, setError] = useState(/** @type {any} */ (null));
  const [busy, setBusy] = useState(false);
  const crumbs = (
    <Breadcrumbs
      items={[{ label: 'My training', to: `${base}/training` }, { label: course.data?.title ?? 'Course' }]}
    />
  );

  if (course.isPending) return <Skeleton className="h-96" />;
  if (course.isError)
    return (
      <>
        {crumbs}
        <ErrorState
          title={
            /** @type {any} */ (course.error).status === 404
              ? 'Course not available'
              : 'This could not be loaded'
          }
          error={course.error}
          onRetry={() => course.refetch()}
        />
      </>
    );
  const c = course.data;
  const questions = c.modules.flatMap((m) => m.questions);
  const unanswered = questions.filter((q) => !answers[q.id]?.length).length;

  const choose = (q, optionId, checked) =>
    setAnswers((a) => {
      const prev = a[q.id] ?? [];
      const next = q.multiple
        ? checked
          ? [...prev, optionId]
          : prev.filter((x) => x !== optionId)
        : [optionId];
      return { ...a, [q.id]: next };
    });

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api(`/schools/${school.id}/training/courses/${courseId}/attempts`, {
        method: 'POST',
        body: { answers: questions.map((q) => ({ questionId: q.id, optionIds: answers[q.id] ?? [] })) },
      });
      setResult(r);
      await qc.invalidateQueries({ queryKey: ['training', school.id] });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        breadcrumbs={crumbs}
        title={c.title}
        description={`${CATEGORY_LABEL[c.category] ?? c.category} · Pass mark ${c.passMark}% · ${
          c.renewalIntervalMonths ? `Renew every ${c.renewalIntervalMonths} months` : 'Does not expire'
        }`}
      />
      {c.description ? <p className="max-w-3xl">{c.description}</p> : null}
      {c.modules.map((m, i) => (
        <Panel key={m.id} title={`${i + 1}. ${m.title}`}>
          <p className="mb-2 text-body-sm text-text-muted">About {m.durationMinutes} minutes</p>
          <div className="max-w-3xl whitespace-pre-wrap">{m.body}</div>
        </Panel>
      ))}
      {questions.length ? (
        <Panel title="Check your understanding">
          {result ? (
            <div className="flex flex-col gap-3" role="status">
              <InlineAlert
                tone={result.passed ? 'success' : 'warning'}
                title={result.passed ? 'You passed' : 'Not passed yet'}
              >
                You scored {result.score}% ({result.correctCount} of {result.questionCount} correct). The pass
                mark is {result.passMark}%.
                {result.passed ? '' : ' Read the modules again and try once more.'}
              </InlineAlert>
              {result.completion ? (
                <p>
                  Completion record{' '}
                  <Link
                    className="font-mono font-semibold underline"
                    to={`${base}/training/completions/${result.completion.id}`}
                  >
                    {result.completion.recordNumber}
                  </Link>
                  {result.completion.expiresOn
                    ? `, valid until ${dayLabel(result.completion.expiresOn)}`
                    : ''}
                  .
                </p>
              ) : null}
              <div>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setResult(null);
                    setAnswers({});
                  }}
                >
                  {result.passed ? 'Take the quiz again' : 'Try again'}
                </Button>
              </div>
            </div>
          ) : (
            <form onSubmit={submit} className="flex flex-col gap-6">
              {questions.map((q, i) => (
                <fieldset key={q.id} className="flex flex-col gap-2">
                  <legend className="mb-1 font-semibold">
                    {i + 1}. {q.prompt}
                    {q.multiple ? (
                      <span className="font-normal text-text-muted"> (choose all that apply)</span>
                    ) : null}
                  </legend>
                  {q.options.map((o) => {
                    const checked = (answers[q.id] ?? []).includes(o.id);
                    return (
                      <label
                        key={o.id}
                        className={cx(
                          'flex cursor-pointer items-center gap-3 rounded-md border px-3 py-2',
                          checked ? 'border-navy-800 bg-navy-100' : 'border-border',
                        )}
                      >
                        <input
                          type={q.multiple ? 'checkbox' : 'radio'}
                          name={`q-${q.id}`}
                          value={o.id}
                          checked={checked}
                          onChange={(e) => choose(q, o.id, e.target.checked)}
                          className="size-4 accent-navy-800"
                        />
                        {o.text}
                      </label>
                    );
                  })}
                </fieldset>
              ))}
              {error ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
              <div className="flex flex-wrap items-center gap-3">
                <Button type="submit" loading={busy}>
                  Submit answers
                </Button>
                {unanswered ? (
                  <span className="text-body-sm text-text-muted">
                    {unanswered} question{unanswered > 1 ? 's' : ''} not answered yet
                  </span>
                ) : null}
              </div>
            </form>
          )}
        </Panel>
      ) : null}
    </>
  );
}
