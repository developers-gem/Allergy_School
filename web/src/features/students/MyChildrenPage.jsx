import { useQuery } from '@tanstack/react-query';
import { Baby } from 'lucide-react';
import { api } from '../../lib/api.js';
import { gradeLabel, humanize, personName } from '../../lib/format.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Avatar,
  EmptyState,
  PageHeader,
  Panel,
  QueryState,
  StatusChip,
  Tag,
} from '../../components/ui/index.js';

/** Guardian view: children linked to the signed-in user in this school (from /me/children). */
export function MyChildrenPage() {
  const { school } = useSchool();
  const children = useQuery({ queryKey: ['me', 'children'], queryFn: () => api('/me/children') });
  return (
    <>
      <PageHeader title="My children" description={school.name} />
      <Panel padded={false}>
        <QueryState
          query={children}
          empty={(d) => d.filter((c) => c.schoolId === school.id).length === 0}
          emptyState={
            <EmptyState
              icon={Baby}
              title="No children linked yet"
              description="The school links your account to your child after checking your relationship. Contact the school office if this takes more than a few days."
            />
          }
        >
          {(d) => (
            <ul className="divide-y divide-border">
              {d
                .filter((c) => c.schoolId === school.id)
                .map((c) => (
                  <li key={c.linkId} className="flex items-center gap-4 px-5 py-4">
                    <Avatar person={c.student} />
                    <div className="flex flex-1 flex-col">
                      <span className="font-medium">
                        {personName(c.student)}
                        {c.student.preferredName ? (
                          <span className="text-text-muted"> (“{c.student.preferredName}”)</span>
                        ) : null}
                      </span>
                      <span className="text-body-sm text-text-muted">
                        {gradeLabel(c.student.grade)} · You are listed as{' '}
                        {humanize(c.relationship).toLowerCase()}
                      </span>
                    </div>
                    {c.isPrimary ? <Tag tone="navy">Primary contact</Tag> : null}
                    <StatusChip status={c.student.enrollmentStatus} />
                  </li>
                ))}
            </ul>
          )}
        </QueryState>
      </Panel>
      <p className="text-body-sm text-text-muted">
        Allergy details, emergency plans and update requests for your children will appear here in an upcoming
        release.
      </p>
    </>
  );
}
