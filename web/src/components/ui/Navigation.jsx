import { NavLink, Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { cx } from './cx.js';

/** @param {{ items: { label: string, to?: string }[] }} props */
export function Breadcrumbs({ items }) {
  return (
    <nav aria-label="Breadcrumb">
      <ol className="flex flex-wrap items-center gap-1 text-body-sm text-text-muted">
        {items.map((item, i) => (
          <li key={item.label} className="flex items-center gap-1">
            {i > 0 ? <ChevronRight aria-hidden="true" className="size-3.5" /> : null}
            {item.to && i < items.length - 1 ? (
              <Link to={item.to} className="hover:text-navy-800 hover:underline">
                {item.label}
              </Link>
            ) : (
              <span aria-current={i === items.length - 1 ? 'page' : undefined} className="text-text">
                {item.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/**
 * Route-based tabs (each tab is a URL so it can be linked and survives reloads).
 * @param {{ label: string, tabs: { to: string, label: string, end?: boolean }[] }} props
 */
export function RouteTabs({ label, tabs }) {
  return (
    <nav aria-label={label} className="border-b border-border">
      <ul className="-mb-px flex gap-1 overflow-x-auto">
        {tabs.map((t) => (
          <li key={t.to}>
            <NavLink
              to={t.to}
              end={t.end}
              className={({ isActive }) =>
                cx(
                  'inline-flex h-10 items-center border-b-2 px-3 text-body-sm font-medium whitespace-nowrap',
                  isActive
                    ? 'border-navy-800 text-navy-800'
                    : 'border-transparent text-text-muted hover:text-text',
                )
              }
            >
              {t.label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** @param {{ title: string, description?: string, actions?: any, breadcrumbs?: any }} props */
export function PageHeader({ title, description, actions, breadcrumbs }) {
  return (
    <header className="flex flex-col gap-2">
      {breadcrumbs}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-h1 font-semibold">{title}</h1>
          {description ? <p className="text-text-muted">{description}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </div>
    </header>
  );
}
