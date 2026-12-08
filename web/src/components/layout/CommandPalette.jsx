import { useEffect, useMemo, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { CornerDownLeft, GraduationCap, Search } from 'lucide-react';
import { api } from '../../lib/api.js';
import { personName } from '../../lib/format.js';
import { cx } from '../ui/index.js';

/**
 * ⌘K palette: jump to pages and (with student.read) search students in scope via the API.
 * @param {{ open: boolean, onOpenChange: (o: boolean) => void, commands: { id: string, label: string, group: string, to: string }[], studentSearchBase?: string | null }} props
 */
export function CommandPalette({ open, onOpenChange, commands, studentSearchBase }) {
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const [debounced, setDebounced] = useState('');
  const [active, setActive] = useState(0);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(text.trim()), 200);
    return () => clearTimeout(t);
  }, [text]);
  useEffect(() => {
    if (!open) {
      setText('');
      setActive(0);
    }
  }, [open]);

  const students = useQuery({
    queryKey: ['palette-students', studentSearchBase, debounced],
    queryFn: () => api(`${studentSearchBase}/students`, { query: { q: debounced, limit: 6 } }),
    enabled: Boolean(open && studentSearchBase && debounced.length >= 2),
  });

  const results = useMemo(() => {
    const q = text.trim().toLowerCase();
    const pages = commands.filter((c) => !q || c.label.toLowerCase().includes(q));
    const found = (students.data ?? []).map((s) => ({
      id: `student-${s.id}`,
      label: `${personName(s)} · ${s.studentNumber}`,
      group: 'Students',
      to: `${studentSearchBase?.replace('/schools/', '/s/')}/students/${s.id}`,
    }));
    return [...found, ...pages];
  }, [text, commands, students.data, studentSearchBase]);

  const go = (r) => {
    onOpenChange(false);
    navigate(r.to);
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="animate-fade-in fixed inset-0 z-40 bg-navy-950/40" />
        <Dialog.Content className="animate-fade-in fixed top-[12vh] left-1/2 z-50 w-[min(92vw,560px)] -translate-x-1/2 overflow-hidden rounded-lg bg-surface shadow-overlay">
          <Dialog.Title className="sr-only">Search and go to</Dialog.Title>
          <Dialog.Description className="sr-only">
            Type to filter pages{studentSearchBase ? ' and search students' : ''}. Use arrow keys and Enter.
          </Dialog.Description>
          <div className="flex items-center gap-2 border-b border-border px-4">
            <Search aria-hidden="true" className="size-4 text-text-subtle" />
            <input
              autoFocus
              role="combobox"
              aria-expanded="true"
              aria-controls="palette-results"
              aria-activedescendant={results[active] ? `pal-${results[active].id}` : undefined}
              aria-label="Search"
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setActive(0);
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setActive((a) => Math.min(a + 1, results.length - 1));
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setActive((a) => Math.max(a - 1, 0));
                } else if (e.key === 'Enter' && results[active]) {
                  e.preventDefault();
                  go(results[active]);
                }
              }}
              placeholder={studentSearchBase ? 'Search students or pages…' : 'Go to a page…'}
              className="h-12 flex-1 bg-transparent text-body outline-none"
            />
          </div>
          <ul
            id="palette-results"
            role="listbox"
            aria-label="Results"
            className="max-h-80 overflow-y-auto p-1"
          >
            {results.length === 0 ? (
              <li className="px-3 py-6 text-center text-body-sm text-text-muted">
                {students.isFetching ? 'Searching…' : 'No matches'}
              </li>
            ) : null}
            {results.map((r, i) => (
              <li
                key={r.id}
                id={`pal-${r.id}`}
                role="option"
                aria-selected={i === active}
                onMouseEnter={() => setActive(i)}
                onClick={() => go(r)}
                className={cx(
                  'flex cursor-pointer items-center gap-3 rounded-md px-3 py-2 text-body-sm',
                  i === active && 'bg-navy-100',
                )}
              >
                {r.group === 'Students' ? (
                  <GraduationCap aria-hidden="true" className="size-4 text-text-muted" />
                ) : (
                  <CornerDownLeft aria-hidden="true" className="size-4 text-text-muted" />
                )}
                <span className="flex-1">{r.label}</span>
                <span className="text-label text-text-subtle">{r.group}</span>
              </li>
            ))}
          </ul>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
