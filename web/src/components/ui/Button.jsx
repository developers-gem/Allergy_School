import { forwardRef } from 'react';
import { Link } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { cx } from './cx.js';

const VARIANTS = {
  primary: 'bg-navy-800 text-white hover:bg-navy-950 disabled:bg-border-strong',
  secondary: 'border border-border-strong bg-surface text-text hover:bg-canvas disabled:text-text-subtle',
  tertiary: 'text-navy-800 hover:bg-navy-100 disabled:text-text-subtle',
  danger: 'bg-red-700 text-white hover:bg-[#912018] disabled:bg-border-strong',
};
const SIZES = { sm: 'h-8 px-3 text-body-sm', md: 'h-10 px-4 text-body', lg: 'h-12 px-5 text-body' };

/**
 * @param {{ variant?: keyof typeof VARIANTS, size?: keyof typeof SIZES, loading?: boolean, icon?: any } & import('react').ButtonHTMLAttributes<HTMLButtonElement>} props
 */
function ButtonImpl(
  {
    variant = 'primary',
    size = 'md',
    loading = false,
    icon: Icon,
    className,
    children,
    disabled,
    type = 'button',
    ...rest
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-md font-medium whitespace-nowrap transition-colors duration-150 disabled:cursor-not-allowed',
        VARIANTS[variant],
        SIZES[size],
        className,
      )}
      {...rest}
    >
      {loading ? (
        <Loader2 aria-hidden="true" className="size-4 animate-spin" />
      ) : Icon ? (
        <Icon aria-hidden="true" className="size-4" />
      ) : null}
      {children}
    </button>
  );
}
export const Button = forwardRef(ButtonImpl);

/** Icon-only button; `label` is required for screen readers. */
export const IconButton =
  /** @type {import('react').ForwardRefExoticComponent<Record<string, any> & import('react').RefAttributes<any>>} */ (
    forwardRef(function IconButton({ label, icon: Icon, className, variant = 'tertiary', ...rest }, ref) {
      return (
        <button
          ref={ref}
          type="button"
          aria-label={label}
          title={label}
          className={cx(
            'inline-flex size-9 items-center justify-center rounded-md transition-colors duration-150',
            variant === 'onDark'
              ? 'text-white hover:bg-white/10'
              : 'text-text-muted hover:bg-navy-100 hover:text-navy-800',
            className,
          )}
          {...rest}
        >
          <Icon aria-hidden="true" className="size-5" />
        </button>
      );
    })
  );

/**
 * A link styled as a button (for navigation actions).
 * @param {{ to: string, variant?: string, size?: string, icon?: any, className?: string, children: any } & Record<string, any>} props
 */
export function ButtonLink({
  to,
  variant = 'primary',
  size = 'md',
  icon: Icon,
  className,
  children,
  ...rest
}) {
  return (
    <Link
      to={to}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-md font-medium whitespace-nowrap transition-colors duration-150',
        VARIANTS[variant],
        SIZES[size],
        className,
      )}
      {...rest}
    >
      {Icon ? <Icon aria-hidden="true" className="size-4" /> : null}
      {children}
    </Link>
  );
}
