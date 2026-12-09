import { useState } from 'react';

/** How a suppressed value reads everywhere: never 0, never a guess. */
export const fewerThan = (threshold) => `Fewer than ${threshold}`;
export const countText = (v, threshold) => (v.suppressed ? fewerThan(threshold) : String(v.count));

const bucketLabel = (b, bucket) => (bucket === 'week' ? `Week of ${b.start}` : b.start);

/**
 * One series of counts over time as thin columns. Single hue, so no legend; values stay in text
 * ink; each column has a hover/focus tooltip; suppressed buckets show a hatched stub and the words
 * "Fewer than N" rather than a number. A table with the same values is the accessible alternative.
 * @param {{ series: { start: string, end: string, count: number|null, suppressed: boolean }[], bucket: 'day'|'week', threshold: number, label: string }} props
 */
export function ActivityChart({ series, bucket, threshold, label }) {
  const [hover, setHover] = useState(/** @type {number|null} */ (null));
  const max = Math.max(threshold, ...series.map((s) => s.count ?? 0));
  const height = 96;
  const shown = series.filter((s) => !s.suppressed).reduce((n, s) => n + (s.count ?? 0), 0);
  const hidden = series.filter((s) => s.suppressed).length;
  const summary = `${label}: ${series.length} ${bucket === 'week' ? 'weeks' : 'days'}, ${shown} events shown${
    hidden ? `, ${hidden} periods with fewer than ${threshold}` : ''
  }.`;
  const active = hover === null ? null : series[hover];
  return (
    <figure className="flex flex-col gap-1">
      <div className="relative">
        <div
          role="img"
          aria-label={summary}
          className="flex items-end gap-[2px] border-b border-border-strong"
          style={{ height }}
          onMouseLeave={() => setHover(null)}
        >
          {series.map((s, i) => {
            const h = s.suppressed ? 6 : s.count ? Math.max(3, (s.count / max) * (height - 8)) : 0;
            return (
              <div
                key={s.start}
                aria-hidden="true"
                className="flex h-full min-w-[3px] flex-1 cursor-default items-end"
                onMouseEnter={() => setHover(i)}
              >
                <div
                  className={
                    s.suppressed
                      ? 'w-full rounded-t-[4px] border border-navy-600 bg-[repeating-linear-gradient(45deg,var(--color-navy-600)_0_1px,transparent_1px_4px)]'
                      : `w-full rounded-t-[4px] ${hover === i ? 'bg-navy-800' : 'bg-navy-600'}`
                  }
                  style={{ height: h }}
                />
              </div>
            );
          })}
        </div>
        {active ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-2 right-0 rounded-md border border-border bg-surface px-2 py-1 text-body-sm shadow-sm"
          >
            {bucketLabel(active, bucket)}:{' '}
            <span className="font-semibold">{countText(active, threshold)}</span>
          </div>
        ) : null}
      </div>
      <figcaption className="flex justify-between text-label text-text-subtle">
        <span>{series[0]?.start}</span>
        <span>{series[series.length - 1]?.end}</span>
      </figcaption>
    </figure>
  );
}
