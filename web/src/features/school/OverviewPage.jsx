import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { GraduationCap, Mail, Shapes, UserPlus } from 'lucide-react';
import { api } from '../../lib/api.js';
import { useAuth } from '../../lib/auth.jsx';
import { useSchool } from '../../lib/school.jsx';
import { KPI, PageHeader, Panel, Skeleton } from '../../components/ui/index.js';

/** Count from a list endpoint's pagination meta (no hard-coded figures). */
function useCount(key, path, query, enabled) {
  return useQuery({
    queryKey: ['count', ...key, query],
    queryFn: async () => (await api(path, { query: { ...query, limit: 1 }, raw: true })).meta.total,
    enabled,
  });
}

function CountKPI({ label, query, hint }) {
  if (query.isPending) return <Skeleton className="h-[108px]" />;
  return (
    <KPI
      label={label}
      value={query.isError ? '—' : query.data}
      hint={query.isError ? 'Could not load' : hint}
    />
  );
}

export function OverviewPage() {
  const { school, can, base } = useSchool();
  const { user } = useAuth();
  const api0 = `/schools/${school.id}`;
  const students = useCount(
    ['students', school.id],
    `${api0}/students`,
    { enrollmentStatus: 'enrolled' },
    can('student.read'),
  );
  const staff = useCount(
    ['members', school.id, 'active'],
    `${api0}/members`,
    { status: 'active' },
    can('member.read'),
  );
  const invites = useCount(
    ['invitations', school.id, 'pending'],
    `${api0}/invitations`,
    { status: 'pending' },
    can('member.read'),
  );
  const rooms = useQuery({
    queryKey: ['classrooms', school.id],
    queryFn: () => api(`${api0}/classrooms`),
    enabled: can('school.read'),
  });

  const actions = [
    can('student.write') && { to: `${base}/students?new=1`, label: 'Add a student', icon: GraduationCap },
    can('member.manage') && {
      to: `${base}/invitations?new=1`,
      label: 'Invite staff or family',
      icon: UserPlus,
    },
    can('school.manage') && { to: `${base}/structure`, label: 'Set up classes and groups', icon: Shapes },
    can('member.read') && { to: `${base}/invitations`, label: 'Review pending invitations', icon: Mail },
  ].filter(Boolean);

  return (
    <>
      <PageHeader title={`Welcome, ${user?.firstName || 'back'}`} description={school.name} />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {can('student.read') ? (
          <CountKPI
            label={can('student.write') ? 'Enrolled students' : 'Your students'}
            query={students}
            hint={can('student.write') ? 'Whole school' : 'In your classes and groups'}
          />
        ) : null}
        {can('member.read') ? (
          <CountKPI label="Active members" query={staff} hint="Staff and families" />
        ) : null}
        {can('member.read') ? (
          <CountKPI label="Pending invitations" query={invites} hint="Not yet accepted" />
        ) : null}
        {can('school.read') ? (
          rooms.isPending ? (
            <Skeleton className="h-[108px]" />
          ) : (
            <KPI
              label="Classrooms"
              value={rooms.isError ? '—' : rooms.data.length}
              hint="Configured this year"
            />
          )
        ) : null}
      </div>
      {actions.length ? (
        <Panel title="Quick actions">
          <ul className="grid gap-2 sm:grid-cols-2">
            {actions.map((a) => (
              <li key={a.to}>
                <Link
                  to={a.to}
                  className="flex items-center gap-3 rounded-md border border-border px-4 py-3 font-medium text-navy-800 hover:bg-navy-100"
                >
                  <a.icon aria-hidden="true" className="size-5" />
                  {a.label}
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
      <p className="text-body-sm text-text-muted">
        Allergy records, emergency plans, cafeteria reviews and training arrive in the next releases. This
        overview will then show what needs attention.
      </p>
    </>
  );
}
