import { ShieldCheck } from 'lucide-react';

/**
 * Split layout: navy panel with product statement and trust notes; form on the right (spec §8.7).
 * @param {{ title: string, subtitle?: string, children: any }} props
 */
export function AuthLayout({ title, subtitle, children }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <aside className="hidden flex-col justify-between bg-navy-950 p-10 text-white lg:flex">
        <div className="flex items-center gap-2 text-h3 font-semibold">
          <img src="/favicon.svg" alt="" className="size-8" />
          Allergy School
        </div>
        <div className="flex max-w-md flex-col gap-4">
          <p className="text-display font-semibold">
            Allergy records, plans and decisions your whole school can rely on.
          </p>
          <ul className="flex flex-col gap-3 text-white/80">
            {[
              'Each school’s records are kept separate and access follows each person’s role.',
              'AI suggestions are always drafts until a qualified person reviews them.',
              'Approved emergency action plans and school procedures always take precedence.',
            ].map((t) => (
              <li key={t} className="flex gap-2">
                <ShieldCheck aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-[#5EEAD4]" />
                {t}
              </li>
            ))}
          </ul>
        </div>
        <p className="text-body-sm text-white/60">
          Not an emergency service. In an emergency, call emergency services and follow the approved plan.
        </p>
      </aside>
      <main className="flex items-center justify-center px-4 py-10">
        <div className="flex w-full max-w-md flex-col gap-6">
          <div className="flex items-center gap-2 text-h3 font-semibold lg:hidden">
            <img src="/favicon.svg" alt="" className="size-8" />
            Allergy School
          </div>
          <div className="flex flex-col gap-1">
            <h1 className="text-h1 font-semibold">{title}</h1>
            {subtitle ? <p className="text-text-muted">{subtitle}</p> : null}
          </div>
          {children}
        </div>
      </main>
    </div>
  );
}
