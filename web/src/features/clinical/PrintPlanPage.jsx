import { useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Printer } from 'lucide-react';
import { api } from '../../lib/api.js';
import { formatDateTime, gradeLabel, personName } from '../../lib/format.js';
import { useSchool } from '../../lib/school.jsx';
import { Button, ButtonLink, EmptyState, QueryState, Skeleton } from '../../components/ui/index.js';
import { PlanView } from './PlanView.jsx';
import { useAllergies, usePlan } from './hooks.js';
import { RecordedSeverity } from './labels.jsx';

/**
 * Printable approved plan with verified allergies. Only the approved (or expired) version is ever
 * printed, never a draft. The app shell is hidden in print.
 */
export function PrintPlanPage() {
  const { studentId = '' } = useParams();
  const { school, base } = useSchool();
  const student = useQuery({
    queryKey: ['student', school.id, studentId],
    queryFn: () => api(`/schools/${school.id}/students/${studentId}`),
  });
  const plan = usePlan(school.id, studentId);
  const allergies = useAllergies(school.id, studentId);
  useEffect(() => {
    document.body.dataset.printing = 'plan';
    return () => {
      delete document.body.dataset.printing;
    };
  }, []);

  if (student.isPending) return <Skeleton className="h-96" />;
  if (student.isError) return <QueryState query={student}>{() => null}</QueryState>;
  const s = student.data;
  const verified = (allergies.data ?? []).filter((a) => a.verificationStatus === 'verified');
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6 bg-surface p-6 print:max-w-none print:p-0">
      <div className="flex flex-wrap gap-2 print:hidden">
        <ButtonLink to={`${base}/students/${s.id}/plan`} variant="secondary" size="sm" icon={ArrowLeft}>
          Back to student
        </ButtonLink>
        <Button size="sm" icon={Printer} onClick={() => window.print()} disabled={!plan.data?.current}>
          Print
        </Button>
      </div>
      <header className="flex flex-col gap-1 border-b-2 border-text pb-3">
        <p className="text-overline font-semibold tracking-[0.06em] uppercase">{school.name}</p>
        <h1 className="text-h1 font-semibold">Emergency plan: {personName(s)}</h1>
        <p className="text-body-sm">
          {s.studentNumber} · {gradeLabel(s.grade)} · {s.classroomName ?? 'No classroom'}
        </p>
      </header>
      <section className="flex flex-col gap-2 break-inside-avoid">
        <h2 className="text-h3 font-semibold">Verified allergies</h2>
        {allergies.isPending ? (
          <Skeleton className="h-16" />
        ) : verified.length ? (
          <table className="w-full border-collapse text-body-sm">
            <thead>
              <tr className="border-b border-border-strong text-left">
                <th scope="col" className="py-1 pr-3">
                  Allergen
                </th>
                <th scope="col" className="py-1 pr-3">
                  Severity (as recorded)
                </th>
                <th scope="col" className="py-1">
                  Avoid
                </th>
              </tr>
            </thead>
            <tbody>
              {verified.map((a) => (
                <tr key={a.id} className="border-b border-border align-top">
                  <td className="py-1 pr-3 font-medium">{a.allergenLabel}</td>
                  <td className="py-1 pr-3">
                    <RecordedSeverity severity={a.recordedSeverity} />
                  </td>
                  <td className="py-1 whitespace-pre-wrap">{a.avoidanceInstructions || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="text-body-sm">No verified allergies on record. Check with the school nurse.</p>
        )}
      </section>
      <QueryState
        query={plan}
        empty={(d) => !d.current}
        emptyState={
          <EmptyState
            title="No approved plan to print"
            description="Drafts and unapproved versions are never printed."
          />
        }
      >
        {(d) => <PlanView version={d.current} />}
      </QueryState>
      <footer className="border-t border-border pt-2 text-body-sm text-text-muted">
        Printed {formatDateTime(new Date().toISOString(), school.timezone)}. Check the app for the current
        version before relying on a paper copy.
        {plan.data?.current?.contentHash ? (
          <span className="block font-mono break-all">
            Fingerprint {plan.data.current.contentHash.slice(0, 16)}
          </span>
        ) : null}
      </footer>
    </div>
  );
}
