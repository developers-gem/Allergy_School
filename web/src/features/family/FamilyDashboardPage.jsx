import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Baby, Bell, ChevronRight, FileHeart, MessageCircleQuestion, MessagesSquare } from 'lucide-react';
import { LANGUAGES } from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { personName } from '../../lib/format.js';
import { liveKeys } from '../../lib/realtime.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Avatar,
  EmptyState,
  PageHeader,
  Panel,
  QueryState,
  Skeleton,
  Tag,
} from '../../components/ui/index.js';
import { dayLabel } from '../training/labels.jsx';

const PLAN_LABEL = {
  approved: { label: 'Approved plan', tone: 'teal' },
  expired: { label: 'Plan past its review date', tone: 'red' },
  none: { label: 'No approved plan yet', tone: 'neutral' },
};
const languageName = (code) => LANGUAGES.find((l) => l.code === code)?.name ?? code;

/** A family member's home: each linked child at a glance, plus unread messages and notifications. */
export function FamilyDashboardPage() {
  const { school, base } = useSchool();
  const q = useQuery({
    queryKey: [...liveKeys.notifications(school.id), 'family-overview'],
    queryFn: () => api(`/schools/${school.id}/family/overview`),
  });
  return (
    <>
      <PageHeader title="Home" description={school.name} />
      <QueryState query={q} loading={<Skeleton className="h-64" />}>
        {(d) => (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <Link
                to={`${base}/messages`}
                className="flex items-center gap-3 rounded-lg border border-border bg-surface p-4 hover:border-navy-800"
              >
                <MessagesSquare aria-hidden="true" className="size-6 text-navy-800" />
                <span className="flex-1">
                  <span className="block font-semibold">Messages</span>
                  <span className="text-body-sm text-text-muted">
                    {d.unreadMessages ? `${d.unreadMessages} unread` : 'No unread messages'}
                  </span>
                </span>
                <ChevronRight aria-hidden="true" className="size-4 text-text-subtle" />
              </Link>
              <Link
                to={`${base}/notifications`}
                className="flex items-center gap-3 rounded-lg border border-border bg-surface p-4 hover:border-navy-800"
              >
                <Bell aria-hidden="true" className="size-6 text-navy-800" />
                <span className="flex-1">
                  <span className="block font-semibold">Notifications</span>
                  <span className="text-body-sm text-text-muted">
                    {d.unreadNotifications ? `${d.unreadNotifications} unread` : 'You are all caught up'}
                  </span>
                </span>
                <ChevronRight aria-hidden="true" className="size-4 text-text-subtle" />
              </Link>
            </div>
            {d.children.length === 0 ? (
              <Panel>
                <EmptyState
                  icon={Baby}
                  title="No children linked yet"
                  description="The school links your account to your child after checking your relationship. Contact the school office if this takes more than a few days."
                />
              </Panel>
            ) : (
              <div className="grid gap-4 lg:grid-cols-2">
                {d.children.map((c) => {
                  const plan = PLAN_LABEL[c.plan.status] ?? PLAN_LABEL.none;
                  return (
                    <Panel key={c.student.id}>
                      <div className="flex items-center gap-3">
                        <Avatar person={c.student} />
                        <h2 className="flex-1 text-h3 font-semibold">
                          <Link
                            to={`${base}/children/${c.student.id}`}
                            className="text-navy-800 underline-offset-2 hover:underline"
                          >
                            {personName(c.student)}
                          </Link>
                        </h2>
                        <Tag tone={/** @type {any} */ (plan.tone)}>{plan.label}</Tag>
                      </div>
                      <ul className="mt-4 flex flex-col gap-2 text-body-sm">
                        <li className="flex items-center gap-2">
                          <FileHeart aria-hidden="true" className="size-4 text-text-muted" />
                          {c.plan.status === 'none'
                            ? 'The nurse has not approved an emergency plan yet.'
                            : `Version ${c.plan.versionNumber}, review by ${dayLabel(c.plan.reviewDate)}`}
                        </li>
                        <li>
                          {c.verifiedAllergies} verified allerg{c.verifiedAllergies === 1 ? 'y' : 'ies'} on
                          record
                          {c.openUpdates ? ` · ${c.openUpdates} of your updates waiting for the nurse` : ''}
                        </li>
                        <li className="flex items-center gap-2">
                          <MessageCircleQuestion aria-hidden="true" className="size-4 text-text-muted" />
                          {c.questions.waiting || c.questions.answered
                            ? `${c.questions.answered} answered question${c.questions.answered === 1 ? '' : 's'}${
                                c.questions.waiting ? `, ${c.questions.waiting} waiting` : ''
                              }`
                            : 'No questions asked about the plan'}
                        </li>
                        {c.translations.length ? (
                          <li>Plan available in: {c.translations.map(languageName).join(', ')}</li>
                        ) : null}
                        {c.incidents?.inReview || c.incidents?.reviewed ? (
                          <li>
                            {c.incidents.inReview + c.incidents.reviewed} incident
                            {c.incidents.inReview + c.incidents.reviewed === 1 ? '' : 's'} recorded at school
                            {c.incidents.inReview ? ` · ${c.incidents.inReview} being reviewed` : ''}
                          </li>
                        ) : null}
                      </ul>
                    </Panel>
                  );
                })}
              </div>
            )}
          </>
        )}
      </QueryState>
    </>
  );
}
