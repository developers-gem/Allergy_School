import { AlertTriangle, CheckCircle2, Info, OctagonAlert, RotateCw } from 'lucide-react';
import { ApiError } from '../../lib/api.js';
import { Button } from './Button.jsx';
import { cx } from './cx.js';

const TONES = {
  info: { cls: 'border-navy-600/30 bg-navy-100 text-navy-950', Icon: Info },
  success: { cls: 'border-teal-700/30 bg-teal-50 text-text', Icon: CheckCircle2, icon: 'text-teal-700' },
  warning: { cls: 'border-amber-700/30 bg-amber-50 text-text', Icon: AlertTriangle, icon: 'text-amber-700' },
  danger: { cls: 'border-red-700/30 bg-red-50 text-text', Icon: OctagonAlert, icon: 'text-red-700' },
};

/** @param {{ tone?: keyof typeof TONES, title?: string, children?: any, className?: string, action?: any }} props */
export function InlineAlert({ tone = 'info', title, children, className, action }) {
  const t = TONES[tone];
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={cx('flex gap-3 rounded-lg border p-3', t.cls, className)}
    >
      <t.Icon aria-hidden="true" className={cx('mt-0.5 size-5 shrink-0', t.icon)} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {title ? <p className="font-semibold">{title}</p> : null}
        {children ? <div className="text-body-sm">{children}</div> : null}
      </div>
      {action}
    </div>
  );
}

/** @param {{ icon?: any, title: string, description?: string, action?: any }} props */
export function EmptyState({ icon: Icon, title, description, action }) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
      {Icon ? (
        <span className="flex size-12 items-center justify-center rounded-full bg-navy-100 text-navy-800">
          <Icon aria-hidden="true" className="size-6" />
        </span>
      ) : null}
      <p className="text-h3 font-semibold">{title}</p>
      {description ? <p className="max-w-md text-text-muted">{description}</p> : null}
      {action}
    </div>
  );
}

/** Error with the server's message, request id (for support) and a retry. @param {{ error: any, onRetry?: () => void, title?: string }} props */
export function ErrorState({ error, onRetry, title = 'This could not be loaded' }) {
  // API errors and plain `{ message }` objects carry text meant for people; other exceptions do not.
  const readable =
    error instanceof ApiError || (error && !(error instanceof Error) && typeof error.message === 'string');
  const message = readable ? error.message : 'Check your connection and try again.';
  const requestId = error instanceof ApiError ? error.requestId : '';
  return (
    <div role="alert" className="flex flex-col items-center gap-3 px-6 py-12 text-center">
      <span className="flex size-12 items-center justify-center rounded-full bg-red-50 text-red-700">
        <OctagonAlert aria-hidden="true" className="size-6" />
      </span>
      <p className="text-h3 font-semibold">{title}</p>
      <p className="max-w-md text-text-muted">{message}</p>
      {requestId ? <p className="font-mono text-body-sm text-text-subtle">Reference: {requestId}</p> : null}
      {onRetry ? (
        <Button variant="secondary" icon={RotateCw} onClick={onRetry}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}

/** @param {{ className?: string }} props */
export function Skeleton({ className }) {
  return <div aria-hidden="true" className={cx('animate-pulse rounded-md bg-border', className)} />;
}

/** Placeholder rows while a table loads. @param {{ rows?: number, label?: string }} props */
export function TableSkeleton({ rows = 5, label = 'Loading' }) {
  return (
    <div role="status" aria-label={label} className="flex flex-col gap-2 p-4">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-9 w-full" />
      ))}
    </div>
  );
}

/**
 * Standard loading / error / empty handling for a TanStack query.
 * @param {{ query: any, empty?: (data: any) => boolean, emptyState?: any, loading?: any, children: (data: any) => any }} props
 */
export function QueryState({ query, empty, emptyState, loading, children }) {
  if (query.isPending) return loading ?? <TableSkeleton />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => query.refetch()} />;
  if (empty && empty(query.data)) return emptyState ?? null;
  return children(query.data);
}
