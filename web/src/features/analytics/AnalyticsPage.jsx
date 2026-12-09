import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ACTIVITY_CATEGORY_LABELS, analyticsSummaryQuerySchema } from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { validate } from '../../lib/forms.js';
import { humanize } from '../../lib/format.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Button,
  DataTable,
  FormField,
  InlineAlert,
  KPI,
  PageHeader,
  Panel,
  QueryState,
  Select,
  Skeleton,
  TextInput,
} from '../../components/ui/index.js';
import { ActivityChart, countText } from './ActivityChart.jsx';
import { InsightsPanel } from './InsightsPanel.jsx';

const RANGES = {
  today: 'Today',
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
  '90d': 'Last 90 days',
  custom: 'Custom',
};

/**
 * School activity counts. Only categories and counts are shown: no names, no record ids, no text.
 * Counts below the school's threshold read "Fewer than N" so no one can be singled out.
 */
export function AnalyticsPage() {
  const { school, can } = useSchool();
  const [range, setRange] = useState('30d');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [applied, setApplied] = useState(/** @type {any} */ ({ range: '30d' }));
  const [rangeErrors, setRangeErrors] = useState(/** @type {Record<string,string>} */ ({}));
  const [asTable, setAsTable] = useState(false);
  const summary = useQuery({
    queryKey: ['analytics', school.id, applied],
    queryFn: () => api(`/schools/${school.id}/analytics/summary`, { query: applied }),
    placeholderData: (prev) => prev,
  });
  const choose = (value) => {
    setRange(value);
    if (value !== 'custom') {
      setRangeErrors({});
      setApplied({ range: value });
    }
  };
  const applyCustom = () => {
    const v = validate(analyticsSummaryQuerySchema, { range: 'custom', start, end });
    const errs = v.errors ?? {};
    if (v.ok && (!start || !end)) errs.start = 'Choose a start and an end date.';
    setRangeErrors(errs);
    if (Object.keys(errs).length) return;
    setApplied({ range: 'custom', start, end });
  };

  return (
    <>
      <PageHeader
        title="Analytics"
        description="How much allergy-safety work is happening across the school. Counts only: no names, no records."
      />
      <div className="flex flex-col gap-4">
        <Panel padded={false}>
          <div className="flex flex-wrap items-end gap-3 px-4 py-3">
            <FormField label="Period">
              <Select value={range} onChange={(e) => choose(e.target.value)}>
                {Object.entries(RANGES).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
            </FormField>
            {range === 'custom' ? (
              <>
                <FormField label="From" error={rangeErrors.start}>
                  <TextInput type="date" value={start} onChange={(e) => setStart(e.target.value)} />
                </FormField>
                <FormField label="To" error={rangeErrors.end}>
                  <TextInput type="date" value={end} onChange={(e) => setEnd(e.target.value)} />
                </FormField>
                <Button variant="secondary" onClick={applyCustom}>
                  Show
                </Button>
              </>
            ) : null}
            <Button
              variant="tertiary"
              className="ml-auto"
              aria-pressed={asTable}
              onClick={() => setAsTable((x) => !x)}
            >
              {asTable ? 'Show charts' : 'Show as tables'}
            </Button>
          </div>
        </Panel>
        <QueryState query={summary} loading={<Skeleton className="h-64" />}>
          {(d) => (
            <>
              {summary.error ? <InlineAlert tone="danger">{summary.error.message}</InlineAlert> : null}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <KPI
                  label="All activity"
                  value={countText(d.total, d.threshold)}
                  hint={`${d.range.start} to ${d.range.end} (${d.range.timeZone})`}
                />
                <KPI
                  label="Busiest area"
                  value={busiest(d) ?? '—'}
                  hint="Among areas with enough activity to show"
                />
                <KPI
                  label="Small counts hidden"
                  value={`Below ${d.threshold}`}
                  hint="Shown as “Fewer than” so no one can be identified"
                />
              </div>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                {d.categories.map((c) => (
                  <CategoryCard key={c.category} c={c} d={d} asTable={asTable} />
                ))}
              </div>
              {can('insights.generate') ? <InsightsPanel range={d.range} /> : null}
            </>
          )}
        </QueryState>
      </div>
    </>
  );
}

function busiest(d) {
  const top = d.categories.filter((c) => !c.suppressed && c.count > 0).sort((a, b) => b.count - a.count)[0];
  return top ? ACTIVITY_CATEGORY_LABELS[top.category] : null;
}

function CategoryCard({ c, d, asTable }) {
  const label = ACTIVITY_CATEGORY_LABELS[c.category] ?? humanize(c.category);
  return (
    <Panel title={label}>
      <div className="flex flex-col gap-3">
        <p className="text-h2 font-semibold">{countText(c, d.threshold)}</p>
        {asTable ? (
          <DataTable
            caption={`${label} by ${d.bucket}`}
            rows={c.series}
            rowKey={(r) => r.start}
            columns={[
              {
                key: 'period',
                header: d.bucket === 'week' ? 'Week starting' : 'Day',
                render: (r) => r.start,
              },
              { key: 'count', header: 'Count', render: (r) => countText(r, d.threshold) },
            ]}
          />
        ) : (
          <ActivityChart series={c.series} bucket={d.bucket} threshold={d.threshold} label={label} />
        )}
        <details>
          <summary className="cursor-pointer text-body-sm text-text-muted">Breakdown</summary>
          <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-body-sm">
            {c.subtypes.map((s) => (
              <div key={s.subtype} className="contents">
                <dt>{humanize(s.subtype)}</dt>
                <dd className="text-right">{countText(s, d.threshold)}</dd>
              </div>
            ))}
          </dl>
        </details>
      </div>
    </Panel>
  );
}
