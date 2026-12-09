import { useEffect, useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import {
  Building2,
  Check,
  ChevronDown,
  ChevronsLeft,
  ChevronsRight,
  LogOut,
  Menu as MenuIcon,
  Search,
  Shield,
  UserRound,
} from 'lucide-react';
import { useAuth } from '../../lib/auth.jsx';
import { useMemberships } from '../../lib/queries.js';
import { personName } from '../../lib/format.js';
import {
  Avatar,
  IconButton,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuRoot,
  MenuSeparator,
  MenuTrigger,
  cx,
} from '../ui/index.js';
import { CommandPalette } from './CommandPalette.jsx';

/**
 * @param {{ nav: { label: string, items: { to: string, label: string, icon: any, end?: boolean }[] }[], currentSchool?: { id: string, name: string } | null, children: any, commands?: any[], studentSearchBase?: string | null, headerActions?: any }} props
 */
export function AppShell({
  nav,
  currentSchool,
  children,
  commands = [],
  studentSearchBase = null,
  headerActions = null,
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const navCommands = nav.flatMap((s) =>
    s.items.map((i) => ({ id: i.to, label: i.label, group: 'Go to', to: i.to })),
  );

  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-[70] focus:rounded-md focus:bg-surface focus:px-3 focus:py-2"
      >
        Skip to main content
      </a>
      <header className="sticky top-0 z-30 flex h-14 print:hidden items-center gap-3 bg-navy-950 px-3 text-white lg:px-4">
        <IconButton
          label="Open navigation"
          icon={MenuIcon}
          variant="onDark"
          className="lg:hidden"
          onClick={() => setMobileOpen((o) => !o)}
        />
        <Link to="/" className="flex items-center gap-2 font-semibold">
          <img src="/favicon.svg" alt="" className="size-7" />
          <span className="hidden sm:inline">Allergy School</span>
        </Link>
        <SchoolSwitcher current={currentSchool} />
        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          className="ml-auto flex h-9 min-w-0 items-center gap-2 rounded-md bg-white/10 px-3 text-body-sm text-white/80 hover:bg-white/15 md:w-80"
        >
          <Search aria-hidden="true" className="size-4 shrink-0" />
          <span className="hidden truncate md:inline">
            {studentSearchBase ? 'Search students, pages…' : 'Go to a page…'}
          </span>
          <kbd className="ml-auto hidden rounded-sm border border-white/20 px-1.5 font-mono text-[11px] md:inline">
            ⌘K
          </kbd>
          <span className="sr-only md:hidden">Search</span>
        </button>
        {headerActions}
        <UserMenu />
      </header>
      <div className="flex flex-1">
        <nav
          aria-label="Main"
          className={cx(
            'fixed inset-y-14 left-0 z-20 flex flex-col border-r print:hidden border-border bg-surface transition-[width] duration-150 lg:sticky lg:top-14 lg:h-[calc(100dvh-56px)]',
            collapsed ? 'lg:w-16' : 'lg:w-62',
            mobileOpen ? 'w-62' : 'w-0 overflow-hidden lg:overflow-visible',
          )}
        >
          <div className="flex-1 overflow-y-auto py-3">
            {nav.map((section) => (
              <div key={section.label} className="mb-3">
                {!collapsed ? (
                  <p className="px-5 pb-1 text-overline font-semibold tracking-[0.06em] text-text-subtle uppercase">
                    {section.label}
                  </p>
                ) : null}
                <ul>
                  {section.items.map((item) => (
                    <li key={item.to}>
                      <NavLink
                        to={item.to}
                        end={item.end}
                        title={collapsed ? item.label : undefined}
                        onClick={() => setMobileOpen(false)}
                        className={({ isActive }) =>
                          cx(
                            'relative mx-2 flex h-10 items-center gap-3 rounded-md px-3 text-body-sm font-medium',
                            isActive
                              ? 'bg-navy-100 text-navy-800 before:absolute before:inset-y-1.5 before:-left-2 before:w-[3px] before:rounded-r before:bg-navy-800'
                              : 'text-text-muted hover:bg-canvas hover:text-text',
                          )
                        }
                      >
                        <item.icon aria-hidden="true" className="size-[18px] shrink-0" />
                        <span className={collapsed ? 'sr-only' : ''}>{item.label}</span>
                      </NavLink>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className="hidden h-11 items-center gap-2 border-t border-border px-5 text-body-sm text-text-muted hover:text-text lg:flex"
            aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'}
          >
            {collapsed ? (
              <ChevronsRight aria-hidden="true" className="size-4" />
            ) : (
              <ChevronsLeft aria-hidden="true" className="size-4" />
            )}
            {!collapsed ? 'Collapse' : null}
          </button>
        </nav>
        <main id="main" tabIndex={-1} className="min-w-0 flex-1 px-4 py-6 lg:px-8 print:p-0">
          <div className="mx-auto flex max-w-7xl flex-col gap-6">{children}</div>
        </main>
      </div>
      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        commands={[...navCommands, ...commands]}
        studentSearchBase={studentSearchBase}
      />
    </div>
  );
}

function SchoolSwitcher({ current }) {
  const { user } = useAuth();
  const memberships = useMemberships();
  const navigate = useNavigate();
  const schools = memberships.data ?? [];
  const isPlatform = user?.platformRole === 'super_admin';
  if (!schools.length && !isPlatform) return null;
  return (
    <MenuRoot>
      <MenuTrigger className="flex h-9 max-w-[45vw] items-center gap-2 rounded-md border border-white/20 px-3 text-body-sm hover:bg-white/10">
        <Building2 aria-hidden="true" className="size-4 shrink-0" />
        <span className="truncate">
          {current?.name ?? (isPlatform ? 'Platform administration' : 'Choose a school')}
        </span>
        <ChevronDown aria-hidden="true" className="size-4 shrink-0" />
      </MenuTrigger>
      <MenuContent align="start">
        {schools.length ? <MenuLabel>Your schools</MenuLabel> : null}
        {schools.map((m) => (
          <MenuItem key={m.school.id} onSelect={() => navigate(`/s/${m.school.id}`)}>
            <span className="flex-1 truncate">{m.school.name}</span>
            {current?.id === m.school.id ? (
              <Check aria-label="Current school" className="size-4 text-navy-800" />
            ) : null}
          </MenuItem>
        ))}
        {isPlatform ? (
          <>
            {schools.length ? <MenuSeparator /> : null}
            <MenuItem icon={Shield} onSelect={() => navigate('/platform')}>
              Platform administration
            </MenuItem>
          </>
        ) : null}
      </MenuContent>
    </MenuRoot>
  );
}

function UserMenu() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  if (!user) return null;
  return (
    <MenuRoot>
      <MenuTrigger className="rounded-full">
        <Avatar person={user} size="sm" />
        <span className="sr-only">Account menu for {personName(user)}</span>
      </MenuTrigger>
      <MenuContent>
        <div className="px-3 py-2">
          <p className="text-body-sm font-semibold">{personName(user)}</p>
          <p className="text-body-sm text-text-muted">{user.email}</p>
        </div>
        <MenuSeparator />
        <MenuItem icon={UserRound} onSelect={() => navigate('/account')}>
          Account & security
        </MenuItem>
        <MenuItem
          icon={LogOut}
          onSelect={async () => {
            await signOut();
            navigate('/login');
          }}
        >
          Sign out
        </MenuItem>
      </MenuContent>
    </MenuRoot>
  );
}
