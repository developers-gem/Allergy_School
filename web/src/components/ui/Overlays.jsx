import { createContext, useCallback, useContext, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import * as Menu from '@radix-ui/react-dropdown-menu';
import { CheckCircle2, OctagonAlert, X } from 'lucide-react';
import { Button, IconButton } from './Button.jsx';
import { cx } from './cx.js';

/**
 * Right-side drawer for create and edit (spec §8.2). Focus is trapped and restored by Radix.
 * @param {{ open: boolean, onOpenChange: (o: boolean) => void, title: string, description?: string, width?: 'md'|'lg', children: any, footer?: any }} props
 */
export function Drawer({ open, onOpenChange, title, description, width = 'md', children, footer }) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="animate-fade-in fixed inset-0 z-40 bg-navy-950/40" />
        <Dialog.Content
          aria-describedby={description ? undefined : undefined}
          className={cx(
            'animate-drawer-in fixed inset-y-0 right-0 z-50 flex w-full flex-col bg-surface shadow-overlay',
            width === 'lg' ? 'max-w-[720px]' : 'max-w-[480px]',
          )}
        >
          <header className="flex items-start justify-between gap-3 border-b border-border px-6 py-4">
            <div>
              <Dialog.Title className="text-h2 font-semibold">{title}</Dialog.Title>
              {description ? (
                <Dialog.Description className="text-body-sm text-text-muted">
                  {description}
                </Dialog.Description>
              ) : (
                <Dialog.Description className="sr-only">{title}</Dialog.Description>
              )}
            </div>
            <Dialog.Close asChild>
              <IconButton label="Close" icon={X} />
            </Dialog.Close>
          </header>
          <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
          {footer ? (
            <footer className="flex justify-end gap-2 border-t border-border px-6 py-4">{footer}</footer>
          ) : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/**
 * Confirmation dialog (dialogs are reserved for confirmations).
 * @param {{ open: boolean, onOpenChange: (o: boolean) => void, title: string, children?: any, confirmLabel: string, tone?: 'primary'|'danger', onConfirm: () => any, loading?: boolean, error?: any }} props
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  children,
  confirmLabel,
  tone = 'primary',
  onConfirm,
  loading,
  error,
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="animate-fade-in fixed inset-0 z-40 bg-navy-950/40" />
        <Dialog.Content
          role="alertdialog"
          className="animate-fade-in fixed top-1/2 left-1/2 z-50 flex w-[min(92vw,440px)] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-lg bg-surface p-6 shadow-overlay"
        >
          <Dialog.Title className="text-h2 font-semibold">{title}</Dialog.Title>
          <Dialog.Description asChild>
            <div className="text-body text-text-muted">{children}</div>
          </Dialog.Description>
          {error ? (
            <p role="alert" className="text-body-sm font-medium text-red-700">
              {error.message ?? 'Something went wrong.'}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Dialog.Close asChild>
              <Button variant="secondary">Cancel</Button>
            </Dialog.Close>
            <Button variant={tone} loading={loading} onClick={onConfirm}>
              {confirmLabel}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

// ---- Toasts (never carry clinical content) -------------------------------------------------------
const ToastContext = createContext(
  /** @type {(msg: string, tone?: 'success'|'danger') => void} */ (() => {}),
);
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState(/** @type {{ id: number, msg: string, tone: string }[]} */ ([]));
  const push = useCallback((msg, tone = 'success') => {
    // nosemgrep: node_insecure_random_generator -- a React key for a toast, not a secret
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, msg, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div aria-live="polite" role="status" className="fixed right-4 bottom-4 z-[60] flex flex-col gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            className="animate-fade-in flex items-center gap-2 rounded-lg bg-navy-950 px-4 py-3 text-body-sm text-white shadow-overlay"
          >
            {t.tone === 'danger' ? (
              <OctagonAlert aria-hidden="true" className="size-4 text-[#FDA29B]" />
            ) : (
              <CheckCircle2 aria-hidden="true" className="size-4 text-[#5EEAD4]" />
            )}
            {t.msg}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

// ---- Dropdown menu -----------------------------------------------------------------------------
export const MenuRoot = Menu.Root;
export const MenuTrigger = Menu.Trigger;
/** @param {{ children: any, align?: 'start'|'end' }} props */
export function MenuContent({ children, align = 'end' }) {
  return (
    <Menu.Portal>
      <Menu.Content
        align={align}
        sideOffset={6}
        className="z-50 min-w-56 rounded-lg border border-border bg-surface p-1 shadow-pop"
      >
        {children}
      </Menu.Content>
    </Menu.Portal>
  );
}
/** @param {{ children: any, onSelect?: () => void, icon?: any }} props */
export function MenuItem({ children, onSelect, icon: Icon }) {
  return (
    <Menu.Item
      onSelect={onSelect}
      className="flex cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-body-sm text-text outline-none data-[highlighted]:bg-navy-100"
    >
      {Icon ? <Icon aria-hidden="true" className="size-4 text-text-muted" /> : null}
      {children}
    </Menu.Item>
  );
}
export function MenuLabel({ children }) {
  return (
    <Menu.Label className="px-3 pt-2 pb-1 text-overline font-semibold tracking-[0.06em] text-text-subtle uppercase">
      {children}
    </Menu.Label>
  );
}
export const MenuSeparator = () => <Menu.Separator className="my-1 h-px bg-border" />;
