import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import { api } from '../../lib/api.js';
import { liveKeys } from '../../lib/realtime.js';
import { useSchool } from '../../lib/school.jsx';

/** Header link to the notification centre with the unread count (kept fresh by live updates). */
export function NotificationBell() {
  const { school, base } = useSchool();
  const q = useQuery({
    queryKey: [...liveKeys.notifications(school.id), 'count'],
    queryFn: () =>
      api(`/schools/${school.id}/notifications`, { query: { unread: 'true', limit: 1 }, raw: true }),
    refetchOnWindowFocus: true,
  });
  const unread = q.data?.meta?.unread ?? 0;
  const label = unread ? `Notifications, ${unread} unread` : 'Notifications';
  return (
    <Link
      to={`${base}/notifications`}
      aria-label={label}
      title={label}
      className="relative flex size-9 items-center justify-center rounded-md text-white hover:bg-white/10"
    >
      <Bell aria-hidden="true" className="size-5" />
      {unread ? (
        <span
          aria-hidden="true"
          className="absolute -top-0.5 -right-0.5 flex min-w-5 items-center justify-center rounded-full bg-amber-50 px-1 text-[11px] font-bold text-amber-700"
        >
          {unread > 99 ? '99+' : unread}
        </span>
      ) : null}
    </Link>
  );
}
