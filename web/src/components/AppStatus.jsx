import { useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';
import { useOnline } from '../lib/online.js';
import { Button } from './ui/Button.jsx';
import { InlineAlert } from './ui/Feedback.jsx';

/**
 * App-wide status strip: an offline banner, and the "new version" prompt from the service worker.
 * Updates never apply on their own: a person chooses Reload, so an open emergency screen is never
 * swapped out mid-use.
 */
export function AppStatus() {
  const online = useOnline();
  const [update, setUpdate] = useState(/** @type {null | { apply: () => Promise<void> }} */ (null));

  useEffect(() => {
    if (!import.meta.env.PROD || typeof navigator === 'undefined' || !('serviceWorker' in navigator))
      return undefined;
    let cancelled = false;
    import('virtual:pwa-register').then(({ registerSW }) => {
      if (cancelled) return;
      const apply = registerSW({
        immediate: true,
        onNeedRefresh: () => setUpdate({ apply: () => apply(true) }),
        // Check for a new version every hour while the app stays open.
        onRegisteredSW: (_url, reg) => {
          if (reg) setInterval(() => reg.update().catch(() => {}), 3_600_000);
        },
      });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (online && !update) return null;
  return (
    <div className="sticky top-0 z-50 flex flex-col gap-2 p-2 print:hidden">
      {!online ? (
        <div
          role="status"
          className="flex items-center gap-3 rounded-lg border border-amber-700/30 bg-amber-50 p-3 font-semibold text-text"
        >
          <WifiOff aria-hidden="true" className="size-5 shrink-0 text-amber-700" />
          You are offline. Information on screen may be out of date, and changes cannot be saved until you are
          back online.
        </div>
      ) : null}
      {update ? (
        <InlineAlert
          tone="info"
          title="A new version of Allergy School is ready"
          action={
            <Button size="sm" onClick={() => update.apply()}>
              Reload
            </Button>
          }
        >
          Reload when you are not in the middle of something. Do not reload while emergency steps are waiting
          to be sent.
        </InlineAlert>
      ) : null}
    </div>
  );
}
