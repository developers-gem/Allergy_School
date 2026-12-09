import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Siren } from 'lucide-react';
import { api } from '../../lib/api.js';
import { gradeLabel, personName } from '../../lib/format.js';
import { useSchool } from '../../lib/school.jsx';
import { Button, Drawer, FormField, InlineAlert, SearchInput, TextInput } from '../../components/ui/index.js';

/** Start (or join) emergency mode for a student and open the emergency screen. */
export function useStartEmergency() {
  const { school, base } = useSchool();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(/** @type {any} */ (null));
  const start = async (studentId, location = '') => {
    setBusy(true);
    setError(null);
    try {
      const r = await api(`/schools/${school.id}/emergency`, {
        method: 'POST',
        body: { studentId, location },
      });
      await qc.invalidateQueries({ queryKey: ['incidents', school.id] });
      navigate(`${base}/emergency/${r.incidentId}`);
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };
  return { start, busy, error };
}

/** One tap from a student's page. */
export function StartEmergencyButton({ studentId }) {
  const { start, busy, error } = useStartEmergency();
  return (
    <div className="flex flex-col items-end gap-1">
      <Button variant="danger" size="lg" icon={Siren} loading={busy} onClick={() => start(studentId)}>
        Emergency mode
      </Button>
      {error ? (
        <p role="alert" className="text-body-sm font-medium text-red-700">
          {error.message}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Search any enrolled student by name (emergencies happen anywhere, so not limited to your classes).
 * @param {{ label: string, onPick: (s: any) => void, actionLabel: (s: any) => string }} props
 */
export function EmergencyStudentSearch({ label, onPick, actionLabel }) {
  const { school } = useSchool();
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 150);
    return () => clearTimeout(t);
  }, [text]);
  const results = useQuery({
    queryKey: ['emergency-students', school.id, q],
    queryFn: () => api(`/schools/${school.id}/emergency/students`, { query: { q } }),
    enabled: q.length >= 1,
  });
  return (
    <div className="flex flex-col gap-2">
      <SearchInput label={label} value={text} onChange={(e) => setText(e.target.value)} />
      {q ? (
        <ul aria-label="Matching students" className="flex flex-col gap-2">
          {results.isPending ? <li className="text-body-sm text-text-muted">Searching…</li> : null}
          {results.data?.length === 0 ? (
            <li className="text-body-sm text-text-muted">No enrolled student found.</li>
          ) : null}
          {(results.data ?? []).map((s) => (
            <li key={s.id}>
              <button
                type="button"
                onClick={() => onPick(s)}
                className="flex w-full flex-col rounded-md border border-border-strong px-3 py-2 text-left hover:bg-navy-100"
              >
                <span className="font-semibold">{actionLabel(s)}</span>
                <span className="text-body-sm text-text-muted">
                  {gradeLabel(s.grade)}
                  {s.classroom ? ` · ${s.classroom}` : ''}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function StartEmergencyDrawer({ open, onOpenChange }) {
  const { start, busy, error } = useStartEmergency();
  const [location, setLocation] = useState('');
  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      title="Start emergency mode"
      description="Find the child. Emergency mode opens their approved plan and records what you do."
    >
      <div className="flex flex-col gap-4">
        {error ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
        <FormField label="Where are you? (optional)">
          <TextInput value={location} maxLength={200} onChange={(e) => setLocation(e.target.value)} />
        </FormField>
        <EmergencyStudentSearch
          label="Child’s name"
          actionLabel={(s) => `Start emergency for ${personName(s)}`}
          onPick={(s) => (busy ? null : start(s.id, location.trim()))}
        />
      </div>
    </Drawer>
  );
}
