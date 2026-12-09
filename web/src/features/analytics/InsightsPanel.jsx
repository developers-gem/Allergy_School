import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ACTIVITY_CATEGORY_LABELS, insightCreateSchema } from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { formatDateTime } from '../../lib/format.js';
import { useSchool } from '../../lib/school.jsx';
import { Button, FormField, InlineAlert, Panel, Tag, TextInput } from '../../components/ui/index.js';
import { AiFrame, AiUnavailable, useAction } from '../operations/common.jsx';
import { TaskFormDrawer } from '../tasks/TaskFormDrawer.jsx';
import { fewerThan } from './ActivityChart.jsx';

const minusDays = (iso, n) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86400000).toISOString().slice(0, 10);

/**
 * AI observations over the suppressed aggregates only. An insight is a draft until a person marks it
 * reviewed (or turns a suggestion into a task); it never changes anything by itself.
 * @param {{ range: { start: string, end: string, days: number } }} props
 */
export function InsightsPanel({ range }) {
  const { school, can } = useSchool();
  const qc = useQueryClient();
  const [start, setStart] = useState(range.days > 90 ? minusDays(range.end, 89) : range.start);
  const [end, setEnd] = useState(range.end);
  const [last, setLast] = useState(/** @type {any} */ (null));
  const { run, busy, errors, error } = useAction();
  const insights = useQuery({
    queryKey: ['insights', school.id],
    queryFn: () => api(`/schools/${school.id}/analytics/insights`, { query: { limit: 5 } }),
  });
  const generate = async () => {
    const out = await run(insightCreateSchema, { start, end }, (body) =>
      api(`/schools/${school.id}/analytics/insights`, { method: 'POST', body }),
    );
    if (!out) return;
    setLast(out);
    await qc.invalidateQueries({ queryKey: ['insights', school.id] });
  };
  return (
    <Panel title="AI insights">
      <div className="flex flex-col gap-4">
        <p className="text-body-sm text-text-muted">
          The AI sees only the counts on this page, with small counts already hidden. It cannot see names,
          records or messages. What it writes is a draft for you to check.
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <FormField label="From" error={errors.start}>
            <TextInput type="date" value={start} onChange={(e) => setStart(e.target.value)} />
          </FormField>
          <FormField label="To" error={errors.end}>
            <TextInput type="date" value={end} onChange={(e) => setEnd(e.target.value)} />
          </FormField>
          <Button loading={busy} onClick={generate}>
            Generate insight
          </Button>
        </div>
        {error && !errors.start && !errors.end ? (
          <InlineAlert tone="danger">{error.message}</InlineAlert>
        ) : null}
        {last && !last.insight ? (
          <AiUnavailable status={last.aiStatus}>The counts above are still available.</AiUnavailable>
        ) : null}
        {(insights.data ?? []).map((i) => (
          <InsightCard key={i.id} insight={i} canConvert={can('task.manage')} />
        ))}
        {insights.data && insights.data.length === 0 && !last ? (
          <p className="text-body-sm text-text-muted">No insights yet.</p>
        ) : null}
      </div>
    </Panel>
  );
}

function InsightCard({ insight: i, canConvert }) {
  const { school } = useSchool();
  const qc = useQueryClient();
  const [converting, setConverting] = useState(/** @type {any} */ (null));
  const { run, busy, error } = useAction();
  const review = async () => {
    const out = await run(
      null,
      null,
      () => api(`/schools/${school.id}/analytics/insights/${i.id}/review`, { method: 'POST' }),
      'Marked as reviewed',
    );
    if (out) await qc.invalidateQueries({ queryKey: ['insights', school.id] });
  };
  const label = (c) => ACTIVITY_CATEGORY_LABELS[c] ?? c;
  const body = (
    <>
      <p className="text-body-sm">
        {i.range.start} to {i.range.end} ({i.range.days} days)
      </p>
      <details>
        <summary className="cursor-pointer text-body-sm">Counts the AI was given</summary>
        <ul className="mt-2 grid grid-cols-1 gap-1 text-body-sm sm:grid-cols-2">
          {i.evidence.map((e) => (
            <li key={e.category}>
              {e.label}: {e.suppressed ? fewerThan(i.threshold) : e.total}
            </li>
          ))}
        </ul>
      </details>
      {i.trends.length ? (
        <section>
          <h4 className="font-semibold">Observations</h4>
          <ul className="flex flex-col gap-1">
            {i.trends.map((t) => (
              <li key={t.observation}>
                <span className="font-medium">{label(t.category)}:</span> {t.observation}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {i.improvements.length ? (
        <section>
          <h4 className="font-semibold">Suggestions</h4>
          <ul className="flex flex-col gap-2">
            {i.improvements.map((s) => (
              <li key={s.suggestion}>
                <p className="font-medium">{s.suggestion}</p>
                <p className="text-body-sm">{s.rationale}</p>
                {canConvert ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="mt-1"
                    onClick={() =>
                      setConverting({
                        title: s.suggestion.slice(0, 200),
                        description: s.rationale,
                        source: { kind: 'activity_insight', refId: i.id },
                      })
                    }
                  >
                    Create a task
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <section>
        <h4 className="font-semibold">Limits</h4>
        <ul className="list-disc pl-5 text-body-sm">
          {i.limitations.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      </section>
      {i.convertedTaskIds.length ? (
        <p className="text-body-sm">{i.convertedTaskIds.length} task(s) created from this insight.</p>
      ) : null}
      {error ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
    </>
  );
  return (
    <>
      {i.reviewed ? (
        <section
          aria-label="Reviewed insight"
          className="flex flex-col gap-3 rounded-lg border border-border p-4"
        >
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold">AI insight</h3>
            <Tag tone="teal">
              Reviewed by {i.reviewedBy ?? 'a member'} · {formatDateTime(i.reviewedAt, school.timezone)}
            </Tag>
          </div>
          {body}
        </section>
      ) : (
        <AiFrame run={i.aiRun} timeZone={school.timezone} title="AI insight: not reviewed">
          {body}
          <div>
            <Button size="sm" loading={busy} onClick={review}>
              Mark as reviewed
            </Button>
          </div>
        </AiFrame>
      )}
      <TaskFormDrawer
        open={Boolean(converting)}
        onClose={() => setConverting(null)}
        initial={converting ?? undefined}
      />
    </>
  );
}
