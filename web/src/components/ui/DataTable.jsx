import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from './Button.jsx';
import { cx } from './cx.js';

/**
 * Accessible data table with a sticky header and optional row activation.
 * @param {{ columns: { key: string, header: any, render?: (row: any) => any, className?: string }[], rows: any[], rowKey?: (row: any) => string, onRowClick?: (row: any) => void, caption: string, rowLabel?: (row: any) => string }} props
 */
export function DataTable({ columns, rows, rowKey = (r) => r.id, onRowClick, caption, rowLabel }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left">
        <caption className="sr-only">{caption}</caption>
        <thead className="sticky top-0 z-[1] bg-canvas">
          <tr>
            {columns.map((c) => (
              <th
                key={c.key}
                scope="col"
                className={cx(
                  'h-10 border-b border-border px-4 text-label font-semibold text-text-muted',
                  c.className,
                )}
              >
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={rowKey(row)}
              className={cx(
                'border-b border-border last:border-0',
                onRowClick && 'cursor-pointer hover:bg-navy-100/50',
              )}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
            >
              {columns.map((c, i) => (
                <td key={c.key} className={cx('h-11 px-4 py-2 text-body-sm', c.className)}>
                  {i === 0 && onRowClick ? (
                    <button
                      type="button"
                      className="text-left font-medium text-navy-800 hover:underline"
                      aria-label={rowLabel ? rowLabel(row) : undefined}
                      onClick={(e) => {
                        e.stopPropagation();
                        onRowClick(row);
                      }}
                    >
                      {c.render ? c.render(row) : row[c.key]}
                    </button>
                  ) : c.render ? (
                    c.render(row)
                  ) : (
                    row[c.key]
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** @param {{ meta: { page: number, pages: number, total: number, limit: number }, onPage: (p: number) => void, noun?: string }} props */
export function Pagination({ meta, onPage, noun = 'items' }) {
  if (!meta || meta.total === 0) return null;
  const from = (meta.page - 1) * meta.limit + 1;
  const to = Math.min(meta.page * meta.limit, meta.total);
  return (
    <nav
      aria-label="Pagination"
      className="flex items-center justify-between gap-3 border-t border-border px-4 py-3"
    >
      <p className="text-body-sm text-text-muted">
        {from}–{to} of {meta.total} {noun}
      </p>
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="secondary"
          icon={ChevronLeft}
          disabled={meta.page <= 1}
          onClick={() => onPage(meta.page - 1)}
        >
          Previous
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={meta.page >= meta.pages}
          onClick={() => onPage(meta.page + 1)}
        >
          Next
          <ChevronRight aria-hidden="true" className="size-4" />
        </Button>
      </div>
    </nav>
  );
}
