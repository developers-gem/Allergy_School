// @ts-check
import {
  AlarmClock,
  BarChart3,
  BookHeart,
  ListChecks,
  Megaphone,
  MessageSquareQuote,
  Bell,
  Siren,
  BookOpenCheck,
  Building2,
  MessageCircleQuestion,
  MessagesSquare,
  ShieldCheck,
  ClipboardCheck,
  Stethoscope,
  UtensilsCrossed,
  ClipboardList,
  FileHeart,
  Inbox,
  GraduationCap,
  Home,
  KeyRound,
  LayoutDashboard,
  Mail,
  ScrollText,
  Settings,
  Shapes,
  Users,
  UsersRound,
} from 'lucide-react';

/**
 * Role-shaped navigation (spec §8.5), filtered by the member's effective permissions.
 * Only sections that exist in this phase are listed: no links to unbuilt screens.
 * @param {string} base `/s/:schoolId`
 * @param {(...p: string[]) => boolean} can
 * @param {string[]} roles
 */
export function schoolNav(base, can, roles) {
  const familyOnly = roles.length > 0 && roles.every((r) => r === 'guardian');
  if (familyOnly) {
    return [
      {
        label: 'Family',
        items: [
          { to: `${base}/home`, label: 'Home', icon: Home },
          { to: `${base}/children`, label: 'My children', icon: GraduationCap },
          { to: `${base}/messages`, label: 'Messages', icon: MessagesSquare },
          { to: `${base}/notifications`, label: 'Notifications', icon: Bell },
        ],
      },
    ];
  }
  const sections = [
    {
      label: 'Care',
      items: [
        { to: base, label: 'Overview', icon: LayoutDashboard, end: true },
        can('student.read') && { to: `${base}/students`, label: 'Students', icon: GraduationCap },
        can('allergy.verify') && { to: `${base}/reviews`, label: 'Family updates', icon: Inbox },
        can('student.read', 'plan.draft') && {
          to: `${base}/plans`,
          label: 'Emergency plans',
          icon: FileHeart,
        },
        can('planQuestion.draft') && {
          to: `${base}/plan-questions`,
          label: 'Plan questions',
          icon: MessageCircleQuestion,
        },
        can('incident.report') && { to: `${base}/incidents`, label: 'Incidents', icon: Siren },
        can('drill.read') && { to: `${base}/drills`, label: 'Drills', icon: AlarmClock },
        can('plan.read') &&
          (can('guide.acknowledge') || can('guide.generate')) && {
            to: `${base}/guides`,
            label: 'Emergency guides',
            icon: BookHeart,
          },
        (can('briefing.receive') || can('briefing.generate') || can('briefing.approve')) && {
          to: `${base}/briefings`,
          label: 'Staff briefings',
          icon: Megaphone,
        },
        can('staffPlanQuestion.ask') && {
          to: `${base}/plan-assistant`,
          label: 'Plan assistant',
          icon: MessageSquareQuote,
        },
        can('escalation.resolve') && {
          to: `${base}/cafeteria/escalations`,
          label: 'Cafeteria escalations',
          icon: Stethoscope,
        },
      ],
    },
    {
      label: 'Operations',
      items: [
        (can('task.update_own') || can('task.manage')) && {
          to: `${base}/tasks`,
          label: 'Tasks',
          icon: ListChecks,
        },
        can('analytics.read') && { to: `${base}/analytics`, label: 'Analytics', icon: BarChart3 },
      ],
    },
    {
      label: 'Cafeteria',
      items: [
        can('cafeteria.review') && {
          to: `${base}/cafeteria`,
          label: 'Menu',
          icon: UtensilsCrossed,
          end: true,
        },
        can('cafeteria.review') && {
          to: `${base}/cafeteria/reviews`,
          label: 'Label reviews',
          icon: ClipboardCheck,
        },
      ],
    },
    {
      label: 'Communication',
      items: [
        can('school.read') && { to: `${base}/messages`, label: 'Messages', icon: MessagesSquare },
        can('school.read') && { to: `${base}/notifications`, label: 'Notifications', icon: Bell },
      ],
    },
    {
      label: 'Training',
      items: [
        can('training.take') && {
          to: `${base}/training`,
          label: 'My training',
          icon: BookOpenCheck,
          end: true,
        },
        can('training.manage') && {
          to: `${base}/training/manage`,
          label: 'Training admin',
          icon: ShieldCheck,
        },
      ],
    },
    {
      label: 'People',
      items: [
        can('member.read') && { to: `${base}/staff`, label: 'Staff', icon: Users },
        can('member.read') && { to: `${base}/families`, label: 'Families', icon: UsersRound },
        can('member.read') && { to: `${base}/invitations`, label: 'Invitations', icon: Mail },
      ],
    },
    {
      label: 'School',
      items: [
        can('school.read') && { to: `${base}/structure`, label: 'Classes & groups', icon: Shapes },
        can('member.read') && { to: `${base}/roles`, label: 'Roles & permissions', icon: KeyRound },
        can('school.manage') && { to: `${base}/settings`, label: 'Settings', icon: Settings },
        can('audit.read') && { to: `${base}/audit`, label: 'Audit log', icon: ScrollText },
      ],
    },
  ];
  return sections.map((s) => ({ ...s, items: s.items.filter(Boolean) })).filter((s) => s.items.length > 0);
}

export const platformNav = [
  {
    label: 'Platform',
    items: [
      { to: '/platform', label: 'Schools', icon: Building2, end: true },
      { to: '/platform/users', label: 'Users', icon: Users },
      { to: '/platform/audit', label: 'Security & audit', icon: ClipboardList },
    ],
  },
];
