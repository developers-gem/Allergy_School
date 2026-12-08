import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { api } from '../../lib/api.js';
import { personName } from '../../lib/format.js';
import { IconButton, SearchInput, Tag } from '../../components/ui/index.js';

/**
 * Search students in the caller's scope and pick one or more.
 * @param {{ schoolId: string, value: { id: string, label: string }[], onChange: (v: { id: string, label: string }[]) => void, max?: number, label?: string }} props
 */
export function StudentPicker({
  schoolId,
  value,
  onChange,
  max = 10,
  label = 'Search students by name or number',
}) {
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 200);
    return () => clearTimeout(t);
  }, [text]);
  const results = useQuery({
    queryKey: ['student-picker', schoolId, q],
    queryFn: () => api(`/schools/${schoolId}/students`, { query: { q, limit: 8 } }),
    enabled: q.length >= 1,
  });
  const chosen = new Set(value.map((v) => v.id));
  return (
    <div className="flex flex-col gap-2">
      {value.length ? (
        <ul aria-label="Selected students" className="flex flex-wrap gap-1.5">
          {value.map((v) => (
            <li key={v.id}>
              <Tag tone="navy" className="gap-0.5 pr-0">
                {v.label}
                <IconButton
                  label={`Remove ${v.label}`}
                  icon={X}
                  className="size-6"
                  onClick={() => onChange(value.filter((x) => x.id !== v.id))}
                />
              </Tag>
            </li>
          ))}
        </ul>
      ) : null}
      {value.length < max ? (
        <>
          <SearchInput label={label} value={text} onChange={(e) => setText(e.target.value)} />
          {q ? (
            <ul
              aria-label="Matching students"
              className="max-h-52 overflow-y-auto rounded-md border border-border"
            >
              {results.isPending ? (
                <li className="px-3 py-2 text-body-sm text-text-muted">Searching…</li>
              ) : null}
              {results.data?.length === 0 ? (
                <li className="px-3 py-2 text-body-sm text-text-muted">No students match.</li>
              ) : null}
              {(results.data ?? []).map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    disabled={chosen.has(s.id)}
                    onClick={() => {
                      onChange([...value, { id: s.id, label: `${personName(s)} · ${s.studentNumber}` }]);
                      setText('');
                    }}
                    className="flex w-full items-center justify-between px-3 py-2 text-left text-body-sm hover:bg-navy-100 disabled:text-text-subtle"
                  >
                    <span>{personName(s)}</span>
                    <span className="font-mono text-text-subtle">{s.studentNumber}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
