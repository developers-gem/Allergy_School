import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageCircleQuestion } from 'lucide-react';
import { LANGUAGES, planQuestionInputSchema } from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { formatDateTime } from '../../lib/format.js';
import { serverFieldErrors, validate } from '../../lib/forms.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Button,
  EmptyState,
  FormField,
  InlineAlert,
  Panel,
  Select,
  Skeleton,
  Tag,
  TextArea,
  useToast,
} from '../../components/ui/index.js';

const STATUS = {
  waiting: { label: 'Waiting for the nurse', tone: 'amber' },
  answered: { label: 'Answered', tone: 'teal' },
  closed: { label: 'Closed', tone: 'neutral' },
};

/**
 * Family: ask the nurse about the approved plan and read released answers. Families only ever
 * receive the question, its status and the answer the nurse released.
 */
export function PlanQuestionsPanel({ studentId }) {
  const { school } = useSchool();
  const qc = useQueryClient();
  const toast = useToast();
  const key = ['family', school.id, studentId, 'plan-questions'];
  const list = useQuery({
    queryKey: key,
    queryFn: () => api(`/schools/${school.id}/family/students/${studentId}/plan-questions`),
  });
  const [question, setQuestion] = useState('');
  const [language, setLanguage] = useState('en');
  const [errors, setErrors] = useState(/** @type {Record<string,string>} */ ({}));
  const [error, setError] = useState(/** @type {any} */ (null));
  const [busy, setBusy] = useState(false);

  const ask = async (e) => {
    e.preventDefault();
    const v = validate(planQuestionInputSchema, { question, language });
    setErrors(v.errors ?? {});
    if (!v.ok) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/schools/${school.id}/family/students/${studentId}/plan-questions`, {
        method: 'POST',
        body: v.data,
      });
      setQuestion('');
      await qc.invalidateQueries({ queryKey: key });
      toast('Question sent to the school nurse');
    } catch (err) {
      setErrors(serverFieldErrors(err));
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel title="Questions about the plan">
      <form onSubmit={ask} className="flex flex-col gap-3">
        <p className="text-body-sm text-text-muted">
          Ask the nurse what the approved plan means. The nurse reviews every answer before you see it. In an
          emergency, follow the plan and call 911; do not wait for an answer here.
        </p>
        {error ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
        <FormField label="Your question" required error={errors.question}>
          <TextArea
            value={question}
            maxLength={2000}
            rows={3}
            onChange={(e) => setQuestion(e.target.value)}
          />
        </FormField>
        <div className="flex flex-wrap items-end gap-3">
          <FormField label="Answer in">
            <Select value={language} onChange={(e) => setLanguage(e.target.value)}>
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.name}
                </option>
              ))}
            </Select>
          </FormField>
          <Button type="submit" loading={busy}>
            Send question
          </Button>
        </div>
      </form>
      <div className="mt-5 border-t border-border pt-4">
        <h3 className="mb-2 font-semibold">Your questions</h3>
        {list.isPending ? <Skeleton className="h-16" /> : null}
        {list.isError ? <InlineAlert tone="danger">{list.error.message}</InlineAlert> : null}
        {list.data?.length === 0 ? (
          <EmptyState icon={MessageCircleQuestion} title="No questions yet" />
        ) : (
          <ul className="flex flex-col gap-4">
            {(list.data ?? []).map((q) => (
              <li key={q.id} className="rounded-md border border-border p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="flex-1 font-medium">{q.question}</p>
                  <Tag tone={/** @type {any} */ (STATUS[q.status].tone)}>{STATUS[q.status].label}</Tag>
                </div>
                <p className="text-body-sm text-text-muted">
                  Asked {formatDateTime(q.createdAt, school.timezone)}
                </p>
                {q.answer ? (
                  <div className="mt-3 flex flex-col gap-2">
                    <p className="whitespace-pre-wrap" lang={q.language}>
                      {q.answer.text}
                    </p>
                    {q.answer.citations.length ? (
                      <div>
                        <p className="text-body-sm font-medium text-text-muted">From the approved plan:</p>
                        <ul className="flex flex-col gap-1">
                          {q.answer.citations.map((c) => (
                            <li key={c.pid} className="border-l-2 border-teal-700 pl-2 text-body-sm">
                              {c.text}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                    {q.answer.notInPlan ? (
                      <p className="text-body-sm text-text-muted">
                        The approved plan does not cover this question.
                      </p>
                    ) : null}
                  </div>
                ) : null}
                {q.status === 'closed' && q.closedReason ? (
                  <p className="mt-2 text-body-sm">Nurse’s note: {q.closedReason}</p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}

/** Family: reviewed translations of the current approved plan, released by the school. */
export function TranslatedPlanPanel({ studentId }) {
  const { school } = useSchool();
  const list = useQuery({
    queryKey: ['family', school.id, studentId, 'translations'],
    queryFn: () => api(`/schools/${school.id}/family/students/${studentId}/plan-translations`),
  });
  const [picked, setPicked] = useState('');
  if (list.isPending || list.isError || !list.data.length) return null;
  const t = list.data.find((x) => x.language === picked) ?? list.data[0];
  return (
    <Panel title="Plan in your language">
      <InlineAlert tone="info">
        This translation was reviewed by the school. The English plan above is the official version; if
        anything differs, follow the English plan and ask the nurse.
      </InlineAlert>
      {list.data.length > 1 ? (
        <FormField label="Language" className="mt-3 max-w-xs">
          <Select value={t.language} onChange={(e) => setPicked(e.target.value)}>
            {list.data.map((x) => (
              <option key={x.language} value={x.language}>
                {x.languageName}
              </option>
            ))}
          </Select>
        </FormField>
      ) : null}
      <article
        lang={t.language}
        dir={t.direction}
        className="mt-4 flex flex-col gap-4"
        aria-label={`Plan in ${t.languageName}`}
      >
        {t.sections.map((s) => (
          <section key={s.key} className="flex flex-col gap-2">
            <h3 className="text-label font-semibold tracking-[0.04em] uppercase">{s.title}</h3>
            {s.paragraphs.map((p) => (
              <p key={p.pid} className="whitespace-pre-wrap">
                {p.text}
              </p>
            ))}
          </section>
        ))}
      </article>
      <p className="mt-3 text-body-sm text-text-muted">
        Released {formatDateTime(t.releasedAt, school.timezone)}
      </p>
    </Panel>
  );
}
