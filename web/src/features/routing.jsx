import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { Compass } from 'lucide-react';
import { useAuth } from '../lib/auth.jsx';
import { useMemberships } from '../lib/queries.js';
import { Button, EmptyState, ErrorState, Skeleton } from '../components/ui/index.js';
import { AuthLayout } from './auth/AuthLayout.jsx';

export function FullPageLoading({ label = 'Loading' }) {
  return (
    <div role="status" aria-label={label} className="flex min-h-dvh flex-col gap-3 p-8">
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-64 w-full" />
    </div>
  );
}

/** Gate for signed-in routes; remembers where the user was going. */
export function RequireAuth() {
  const { status } = useAuth();
  const location = useLocation();
  if (status === 'loading') return <FullPageLoading label="Restoring your session" />;
  if (status === 'signedOut')
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return <Outlet />;
}

/**
 * "/" for everyone: signed-out visitors see the public home page; signed-in users go to their school.
 * @param {{ landing: any }} props the public page (passed in so it can load lazily)
 */
export function RootRoute({ landing }) {
  const { status } = useAuth();
  if (status === 'loading') return <FullPageLoading label="Restoring your session" />;
  if (status === 'signedOut') return landing;
  return <HomeRedirect />;
}

/** Land on the right home: the first school, or platform administration for super admins. */
export function HomeRedirect() {
  const { user, signOut } = useAuth();
  const memberships = useMemberships();
  if (memberships.isPending) return <FullPageLoading />;
  if (memberships.isError)
    return <ErrorState error={memberships.error} onRetry={() => memberships.refetch()} />;
  const first = memberships.data[0];
  if (first) return <Navigate to={`/s/${first.school.id}`} replace />;
  if (user?.platformRole === 'super_admin') return <Navigate to="/platform" replace />;
  return (
    <AuthLayout title="No school yet" subtitle="Your account is not an active member of any school.">
      <p className="text-text-muted">
        If you expected access, ask your school administrator to invite you or to reactivate your membership.
      </p>
      <Button variant="secondary" onClick={() => signOut()}>
        Sign out
      </Button>
    </AuthLayout>
  );
}

export function NotFoundPage() {
  return (
    <EmptyState
      icon={Compass}
      title="Page not found"
      description="This page does not exist, or you do not have access to it."
      action={
        <Button variant="secondary" onClick={() => window.history.back()}>
          Go back
        </Button>
      }
    />
  );
}
