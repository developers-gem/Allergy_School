import { useId } from 'react';
import * as RadixCheckbox from '@radix-ui/react-checkbox';
import { Check } from 'lucide-react';
import { cx } from './cx.js';

/**
 * @param {{ label: any, description?: string, checked: boolean, onCheckedChange: (v: boolean) => void, disabled?: boolean, className?: string }} props
 */
export function Checkbox({ label, description, checked, onCheckedChange, disabled, className }) {
  const id = useId();
  return (
    <div className={cx('flex items-start gap-3', className)}>
      <RadixCheckbox.Root
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(v) => onCheckedChange(v === true)}
        aria-describedby={description ? `${id}-d` : undefined}
        className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-sm border border-border-strong bg-surface data-[state=checked]:border-navy-800 data-[state=checked]:bg-navy-800 disabled:opacity-50"
      >
        <RadixCheckbox.Indicator>
          <Check aria-hidden="true" className="size-3.5 text-white" strokeWidth={3} />
        </RadixCheckbox.Indicator>
      </RadixCheckbox.Root>
      <div className="flex flex-col">
        <label htmlFor={id} className="text-body text-text">
          {label}
        </label>
        {description ? (
          <span id={`${id}-d`} className="text-body-sm text-text-muted">
            {description}
          </span>
        ) : null}
      </div>
    </div>
  );
}
