import { Suspense } from 'react';
import { useMemo } from 'react';
import { Navigate, Outlet, useLocation, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api.js';
import { SchoolContext, makeCan } from '../../lib/school.jsx';
import { schoolNav } from '../../lib/navigation.js';
import { AppShell } from '../../components/layout/AppShell.jsx';
import { ErrorState, InlineAlert, Skeleton } from '../../components/ui/index.js';
import { FullPageLoading } from '../routing.jsx';
import { NotificationBell } from '../notifications/NotificationBell.jsx';
import { useLiveUpdates } from '../../lib/realtime.js';

export function SchoolLayout() {
  const { schoolId = '' } = useParams();
  const location = useLocation();
  const school = useQuery({ queryKey: ['school', schoolId], queryFn: () => api(`/schools/${schoolId}`) });
  useLiveUpdates(school.data ? schoolId : '');
  const base = `/s/${schoolId}`;
  const ctx = useMemo(
    () => (school.data ? { school: school.data, can: makeCan(school.data.myPermissions), base } : null),
    [school.data, base],
  );

  if (school.isPending) return <FullPageLoading label="Loading school" />;
  if (school.isError) {
    return (
      <AppShell nav={[]} currentSchool={null}>
        <ErrorState title="School unavailable" error={school.error} onRetry={() => school.refetch()} />
      </AppShell>
    );
  }
  const roles = school.data.myRoles;
  const familyOnly = roles.every((r) => r === 'guardian');
  if (familyOnly && location.pathname.replace(/\/$/, '') === base)
    return <Navigate to={`${base}/home`} replace />;

  return (
    <SchoolContext.Provider value={ctx}>
      <AppShell
        nav={schoolNav(base, ctx.can, roles)}
        currentSchool={{ id: school.data.id, name: school.data.name }}
        studentSearchBase={ctx.can('student.read') ? `/schools/${schoolId}` : null}
        headerActions={<NotificationBell />}
      >
        {school.data.status === 'onboarding' ? (
          <InlineAlert tone="warning" title="This school is still being set up">
            Finish the school profile and invite your team. The school becomes active when its first
            administrator joins.
          </InlineAlert>
        ) : null}
        <Suspense fallback={<Skeleton className="h-96" />}>
          <Outlet />
        </Suspense>
      </AppShell>
    </SchoolContext.Provider>
  );
}
