import { useEffect } from 'react';
import {
  BookOpenCheck,
  ClipboardList,
  HeartPulse,
  LogIn,
  MessagesSquare,
  ShieldCheck,
  Siren,
  Users,
  Utensils,
} from 'lucide-react';
import { ButtonLink } from '../../components/ui/index.js';

// Public home page for signed-out visitors at "/". Content follows the prototype's landing page;
// the layout and styling use this app's own design tokens. Claims describe only features that exist.
const FEATURES = [
  {
    icon: ShieldCheck,
    title: 'Secure allergy records',
    text: 'Each student’s allergies, as verified by the school nurse. Staff see what their role allows; families see only their own children.',
  },
  {
    icon: Utensils,
    title: 'Cafeteria checks',
    text: 'Menu items are compared with students’ recorded allergies, and cafeteria staff confirm each decision before food is served.',
  },
  {
    icon: HeartPulse,
    title: 'Emergency plans',
    text: 'Signed action plans with warning signs, steps to take and where medication is kept, ready to open or print.',
  },
  {
    icon: BookOpenCheck,
    title: 'Staff training',
    text: 'Short courses on recognising reactions and avoiding cross-contact, with completion tracking for administrators.',
  },
  {
    icon: MessagesSquare,
    title: 'Family messages',
    text: 'Conversations between families and school staff, plus questions about the plan answered by the nurse.',
  },
  {
    icon: Siren,
    title: 'Incidents and drills',
    text: 'A focused emergency mode for staff, incident reports reviewed and signed by a person, and practice drills.',
  },
];

const ROLES = [
  { title: 'School nurses', text: 'Verify allergies, approve plans and answer family questions.' },
  {
    title: 'Cafeteria teams',
    text: 'Review ingredient labels and check menus against the students they serve.',
  },
  {
    title: 'Teachers and staff',
    text: 'See the students in their classes, role briefings and emergency guides.',
  },
  { title: 'Families', text: 'Follow their child’s plan, suggest changes and message the school.' },
  { title: 'Administrators', text: 'Invite people, set roles, run drills and follow training and activity.' },
];

function Brand({ onDark = false }) {
  return (
    <span className={`flex items-center gap-2 text-h3 font-semibold ${onDark ? 'text-white' : ''}`}>
      <img src="/favicon.svg" alt="" className="size-8" />
      Allergy School
    </span>
  );
}

export function LandingPage() {
  useEffect(() => {
    document.title = 'Allergy School — Food allergy management for schools';
  }, []);

  return (
    <div className="min-h-dvh bg-canvas">
      <header className="bg-navy-950">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-6 py-4">
          <Brand onDark />
          <ButtonLink to="/login" variant="secondary" size="sm" icon={LogIn}>
            Sign in
          </ButtonLink>
        </div>
      </header>

      <main>
        <section className="bg-navy-950 text-white">
          <div className="mx-auto grid max-w-6xl gap-10 px-6 pt-12 pb-16 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:items-center lg:pt-16 lg:pb-20">
            <div className="flex flex-col gap-6">
              <p className="w-fit rounded-full border border-white/20 px-3 py-1 text-body-sm text-white/80">
                For schools, daycares and learning centres
              </p>
              <h1 className="text-[34px] leading-[42px] font-semibold sm:text-[44px] sm:leading-[52px]">
                Every lunch, every classroom — <span className="text-[#5EEAD4]">allergy-safe.</span>
              </h1>
              <p className="max-w-xl text-[17px] leading-[28px] text-white/80">
                One calm, shared place for nurses, cafeteria teams, teachers and families to keep children
                with food allergies safe.
              </p>
              <div className="flex flex-wrap gap-3">
                <ButtonLink to="/login" size="lg" className="bg-white !text-navy-950 hover:bg-navy-100">
                  Get started
                </ButtonLink>
                <a
                  href="#how-access-works"
                  className="inline-flex h-12 items-center rounded-md border border-white/30 px-5 font-medium text-white transition-colors duration-150 hover:bg-white/10"
                >
                  How access works
                </a>
              </div>
            </div>
            <ul
              aria-label="Safeguards"
              className="flex flex-col gap-3 rounded-lg border border-white/15 bg-white/5 p-6"
            >
              {[
                'Each school’s records are kept separate, and access follows each person’s role.',
                'AI suggestions are always drafts until a qualified person reviews them.',
                'Approved emergency action plans and school procedures always take precedence.',
              ].map((t) => (
                <li key={t} className="flex gap-3 text-white/85">
                  <ShieldCheck aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-[#5EEAD4]" />
                  {t}
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section aria-labelledby="features-heading" className="mx-auto max-w-6xl px-6 py-16">
          <h2 id="features-heading" className="text-display font-semibold">
            Everything a school needs, in one place
          </h2>
          <p className="mt-2 max-w-2xl text-text-muted">
            The same records and plans support every person who looks after a child during the school day.
          </p>
          <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f) => (
              <li
                key={f.title}
                className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-6"
              >
                <span className="flex size-10 items-center justify-center rounded-md bg-navy-100 text-navy-800">
                  <f.icon aria-hidden="true" className="size-5" />
                </span>
                <h3 className="text-h3 font-semibold">{f.title}</h3>
                <p className="text-text-muted">{f.text}</p>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="roles-heading" className="border-y border-border bg-surface">
          <div className="mx-auto max-w-6xl px-6 py-16">
            <h2 id="roles-heading" className="flex items-center gap-2 text-display font-semibold">
              <Users aria-hidden="true" className="size-7 text-navy-600" />
              Built for every role
            </h2>
            <ul className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-5">
              {ROLES.map((r) => (
                <li key={r.title} className="flex flex-col gap-1 border-l-2 border-teal-700 pl-4">
                  <h3 className="text-h3 font-semibold">{r.title}</h3>
                  <p className="text-body-sm text-text-muted">{r.text}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section
          id="how-access-works"
          aria-labelledby="access-heading"
          className="mx-auto max-w-6xl scroll-mt-6 px-6 py-16"
        >
          <div className="flex flex-col gap-6 rounded-lg border border-border bg-surface p-8 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex max-w-2xl flex-col gap-2">
              <h2 id="access-heading" className="flex items-center gap-2 text-h1 font-semibold">
                <ClipboardList aria-hidden="true" className="size-6 text-navy-600" />
                How access works
              </h2>
              <p className="text-text-muted">
                Allergy School holds children’s health information, so accounts are created by invitation
                only. Your school administrator sends an invitation to your email address; open the link to
                set your password, then sign in here. If you expected an invitation and have not received one,
                contact your school.
              </p>
            </div>
            <ButtonLink to="/login" size="lg" icon={LogIn}>
              Sign in
            </ButtonLink>
          </div>
        </section>
      </main>

      <footer className="bg-navy-950">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 px-6 py-8 sm:flex-row sm:items-center sm:justify-between">
          <Brand onDark />
          <p className="max-w-xl text-body-sm text-white/70">
            Not an emergency service. In an emergency, call emergency services and follow the child’s approved
            plan.
          </p>
        </div>
      </footer>
    </div>
  );
}
