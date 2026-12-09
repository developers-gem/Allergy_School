import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { taskAnalysisSchema } from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { formatDateTime } from '../../lib/format.js';
import { useSchool } from '../../lib/school.jsx';
import { Button, Checkbox, InlineAlert, Panel, Tag } from '../../components/ui/index.js';
import { AiFrame, AiUnavailable, RISK, StatusTag, useAction } from '../operations/common.jsx';

const KINDS = {
  blockers: { label: 'Look for shared blockers', title: 'Shared blockers' },
  priorities: { label: 'Review priorities', title: 'Priority review' },
};

/**
 * Read-only AI review of selected tasks. It never changes a task: a person decides what to do with
 * each suggestion.
 * @param {{ selected: any[], onClear: () => void }} props
 */
export function TaskAnalysisPanel({ selected, onClear }) {
  const { school } = useSchool();
  const qc = useQueryClient();
  const [confirmed, setConfirmed] = useState(false);
  const [shown, setShown] = useState(/** @type {any} */ (null));
  const { run, busy, errors, error } = useAction();
  const recent = useQuery({
    queryKey: ['tasks', school.id, 'analyses'],
    queryFn: async () => {
      const [b, p] = await Promise.all(
        ['blockers', 'priorities'].map((k) =>
          api(`/schools/${school.id}/tasks/analysis/${k}`, { query: { limit: 3 } }),
        ),
      );
      return [...b, ...p].sort((x, y) => String(y.createdAt).localeCompare(String(x.createdAt))).slice(0, 4);
    },
  });
  const analyse = async (kind) => {
    const out = await run(
      taskAnalysisSchema,
      { taskIds: selected.map((t) => t.id), confirmedNonPersonal: confirmed || undefined },
      (body) => api(`/schools/${school.id}/tasks/analysis/${kind}`, { method: 'POST', body }),
    );
    if (!out) return;
    setShown(out);
    setConfirmed(false);
    await qc.invalidateQueries({ queryKey: ['tasks', school.id, 'analyses'] });
  };
  return (
    <Panel title="AI task review">
      <div className="flex flex-col gap-4">
        <p className="text-body-sm text-text-muted">
          Select up to 20 tasks in the table, then ask for a review. The review only reads the tasks: it never
          changes an owner, date, priority or status. Names in the task text are replaced before anything is
          sent.
        </p>
        <p aria-live="polite" className="text-body-sm">
          {selected.length ? `${selected.length} selected` : 'No tasks selected.'}
          {selected.length ? (
            <Button variant="tertiary" size="sm" className="ml-2" onClick={onClear}>
              Clear selection
            </Button>
          ) : null}
        </p>
        <Checkbox
          label="I checked that the selected task text holds no personal or medical details."
          checked={confirmed}
          onCheckedChange={setConfirmed}
        />
        {errors.confirmedNonPersonal ? (
          <InlineAlert tone="danger">Confirm the check before sending.</InlineAlert>
        ) : null}
        {errors.taskIds ? <InlineAlert tone="danger">{errors.taskIds}</InlineAlert> : null}
        {error && !Object.keys(errors).length ? (
          <InlineAlert tone="danger">{error.message}</InlineAlert>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {Object.entries(KINDS).map(([k, v]) => (
            <Button
              key={k}
              variant="secondary"
              loading={busy}
              disabled={!selected.length}
              onClick={() => analyse(k)}
            >
              {v.label}
            </Button>
          ))}
        </div>
        {shown ? <AnalysisResult analysis={shown} /> : null}
        {recent.data?.length ? (
          <section>
            <h3 className="font-semibold">Earlier reviews</h3>
            <ul className="flex flex-col gap-1">
              {recent.data.map((a) => (
                <li key={a.id}>
                  <Button variant="tertiary" size="sm" onClick={() => setShown(a)}>
                    {KINDS[a.kind].title} · {a.tasks.length} tasks ·{' '}
                    {formatDateTime(a.createdAt, school.timezone)}
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </Panel>
  );
}

/** @param {{ analysis: any }} props */
export function AnalysisResult({ analysis }) {
  const { school, base } = useSchool();
  const title = (n) => analysis.tasks.find((t) => t.taskNumber === n);
  const taskLinks = (numbers) => (
    <span className="flex flex-wrap gap-1">
      {numbers.map((n) => {
        const t = title(n);
        return t ? (
          <Link key={n} to={`${base}/tasks/${t.taskId}`} className="text-navy-800 underline">
            {n}. {t.title}
          </Link>
        ) : null;
      })}
    </span>
  );
  if (!analysis.result) return <AiUnavailable status={analysis.aiRun?.status} />;
  const r = analysis.result;
  return (
    <AiFrame
      run={analysis.aiRun}
      timeZone={school.timezone}
      title={`${KINDS[analysis.kind].title}: AI suggestions, not reviewed`}
      note="These are suggestions only. Nothing about the tasks was changed."
    >
      <p className="text-body-sm">As of {analysis.asOf}. Tasks reviewed:</p>
      <ol className="list-decimal pl-5 text-body-sm">
        {analysis.tasks.map((t) => (
          <li key={t.taskId}>
            {t.title}
            {t.evidence?.overdue ? (
              <Tag tone="red" className="ml-1">
                Overdue
              </Tag>
            ) : null}
          </li>
        ))}
      </ol>
      {analysis.kind === 'blockers' ? (
        <>
          <h4 className="font-semibold">Possible shared blockers</h4>
          {r.blockers.length ? (
            <ul className="flex flex-col gap-2">
              {r.blockers.map((b) => (
                <li key={b.title}>
                  <p className="font-medium">{b.title}</p>
                  <p>{b.observation}</p>
                  {taskLinks(b.taskNumbers)}
                </li>
              ))}
            </ul>
          ) : (
            <p>No shared blocker was found.</p>
          )}
          <h4 className="font-semibold">Suggested next steps</h4>
          <ul className="flex flex-col gap-2">
            {r.nextSteps.map((s) => (
              <li key={s.suggestion}>
                <p className="font-medium">{s.suggestion}</p>
                <p className="text-body-sm">{s.rationale}</p>
                {taskLinks(s.taskNumbers)}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <>
          <h4 className="font-semibold">Risk to the due date</h4>
          <ul className="flex flex-col gap-2">
            {r.priorities.map((p) => (
              <li key={p.taskNumber}>
                <p className="flex flex-wrap items-center gap-2">
                  {taskLinks([p.taskNumber])}
                  <StatusTag map={RISK} value={p.risk} />
                </p>
                <p className="text-body-sm">{p.rationale}</p>
                <p className="text-body-sm">Next step: {p.nextStep}</p>
              </li>
            ))}
          </ul>
        </>
      )}
      <h4 className="font-semibold">Limits of this review</h4>
      <ul className="list-disc pl-5 text-body-sm">
        {r.limitations.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
    </AiFrame>
  );
}
