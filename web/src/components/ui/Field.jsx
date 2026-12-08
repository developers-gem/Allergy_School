import { cloneElement, forwardRef, isValidElement, useId } from 'react';
import { Search } from 'lucide-react';
import { cx } from './cx.js';

const inputBase =
  'w-full rounded-md border bg-surface px-3 text-body text-text placeholder:text-text-subtle disabled:bg-canvas disabled:text-text-subtle';
const border = (error) => (error ? 'border-red-700' : 'border-border-strong');

/**
 * Label, hint, error and required marker wired to the control with aria attributes.
 * @param {{ label: string, hint?: string, error?: string, required?: boolean, children: any, className?: string }} props
 */
export function FormField({ label, hint, error, required, children, className }) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const control = isValidElement(children)
    ? cloneElement(/** @type {any} */ (children), {
        id,
        'aria-invalid': error ? true : undefined,
        'aria-describedby': [hintId, errorId].filter(Boolean).join(' ') || undefined,
        'aria-required': required || undefined,
        error,
      })
    : children;
  return (
    <div className={cx('flex flex-col gap-1.5', className)}>
      <label htmlFor={id} className="text-label font-medium text-text">
        {label}
        {required ? (
          <span className="text-red-700" aria-hidden="true">
            {' '}
            *
          </span>
        ) : null}
      </label>
      {control}
      {hint ? (
        <p id={hintId} className="text-body-sm text-text-muted">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} className="text-body-sm font-medium text-red-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export const TextInput =
  /** @type {import('react').ForwardRefExoticComponent<Record<string, any> & import('react').RefAttributes<any>>} */ (
    forwardRef(function TextInput({ error, className, ...rest }, ref) {
      return <input ref={ref} className={cx(inputBase, 'h-10', border(error), className)} {...rest} />;
    })
  );

export const TextArea =
  /** @type {import('react').ForwardRefExoticComponent<Record<string, any> & import('react').RefAttributes<any>>} */ (
    forwardRef(function TextArea({ error, className, maxLength, value, ...rest }, ref) {
      return (
        <div className="flex flex-col gap-1">
          <textarea
            ref={ref}
            maxLength={maxLength}
            value={value}
            className={cx(inputBase, 'min-h-24 resize-y py-2', border(error), className)}
            {...rest}
          />
          {maxLength ? (
            <span className="self-end text-body-sm text-text-subtle" aria-live="polite">
              {String(value ?? '').length}/{maxLength}
            </span>
          ) : null}
        </div>
      );
    })
  );

/** Native select: fully accessible and keyboard friendly on every platform. */
export const Select =
  /** @type {import('react').ForwardRefExoticComponent<Record<string, any> & import('react').RefAttributes<any>>} */ (
    forwardRef(function Select({ error, className, children, ...rest }, ref) {
      return (
        <select ref={ref} className={cx(inputBase, 'h-10 pr-8', border(error), className)} {...rest}>
          {children}
        </select>
      );
    })
  );

/** @param {{ label: string, className?: string } & Record<string, any>} props */
export function SearchInput({ label, className, ...rest }) {
  return (
    <div className={cx('relative', className)}>
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-text-subtle"
      />
      <input
        type="search"
        aria-label={label}
        placeholder={label}
        className={cx(inputBase, 'h-10 border-border-strong pl-9')}
        {...rest}
      />
    </div>
  );
}
