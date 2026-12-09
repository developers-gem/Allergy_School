import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Languages } from 'lucide-react';
import { LANGUAGES } from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { formatDateTime } from '../../lib/format.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Button,
  DataTable,
  EmptyState,
  FormField,
  InlineAlert,
  Panel,
  QueryState,
  Select,
  TableSkeleton,
  Tag,
} from '../../components/ui/index.js';
import { TRANSLATION_STATUS } from './labels.js';

/** Staff: translations of this student's approved plan, and starting a new one. */
export function TranslationsTab({ student }) {
  const { school, base } = useSchool();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [language, setLanguage] = useState('es');
  const [error, setError] = useState(/** @type {any} */ (null));
  const [busy, setBusy] = useState(false);
  const list = useQuery({
    queryKey: ['translations', school.id, student.id],
    queryFn: () => api(`/schools/${school.id}/students/${student.id}/plan-translations`),
  });
  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const t = await api(`/schools/${school.id}/students/${student.id}/plan-translations`, {
        method: 'POST',
        body: { language },
      });
      await qc.invalidateQueries({ queryKey: ['translations', school.id] });
      navigate(`${base}/translations/${t.id}`);
    } catch (e) {
      if (e.code === 'TRANSLATION_EXISTS' && e.details?.[0]?.message)
        navigate(`${base}/translations/${e.details[0].message}`);
      else setError(e);
      setBusy(false);
    }
  };
  return (
    <>
      <Panel title="Translate the approved plan">
        <p className="mb-3 max-w-3xl text-body-sm text-text-muted">
          The English plan stays the official record. A translation reaches families only after a reviewer
          checks every paragraph, resolves fidelity flags, approves and releases it. With AI turned off, a
          reviewer writes each paragraph.
        </p>
        {error ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
        <div className="flex flex-wrap items-end gap-3">
          <FormField label="Language">
            <Select value={language} onChange={(e) => setLanguage(e.target.value)}>
              {LANGUAGES.filter((l) => l.code !== 'en').map((l) => (
                <option key={l.code} value={l.code}>
                  {l.name}
                </option>
              ))}
            </Select>
          </FormField>
          <Button loading={busy} onClick={start}>
            Start translation
          </Button>
        </div>
      </Panel>
      <Panel title="Translations" padded={false}>
        <QueryState
          query={list}
          loading={<TableSkeleton rows={2} label="Loading translations" />}
          empty={(d) => d.length === 0}
          emptyState={<EmptyState icon={Languages} title="No translations yet" />}
        >
          {(d) => (
            <DataTable
              caption="Plan translations"
              rows={d}
              rowLabel={(t) => `Open ${t.languageName} translation`}
              onRowClick={(t) => navigate(`${base}/translations/${t.id}`)}
              columns={[
                { key: 'language', header: 'Language', render: (t) => t.languageName },
                {
                  key: 'status',
                  header: 'Status',
                  render: (t) => (
                    <Tag tone={/** @type {any} */ (TRANSLATION_STATUS[t.status].tone)}>
                      {TRANSLATION_STATUS[t.status].label}
                    </Tag>
                  ),
                },
                {
                  key: 'current',
                  header: 'Plan version',
                  render: (t) => (t.current ? 'Current' : 'Older version'),
                },
                {
                  key: 'open',
                  header: 'To resolve',
                  render: (t) =>
                    t.status === 'draft' ? `${t.flaggedCount} flagged · ${t.emptyCount} empty` : '—',
                },
                {
                  key: 'updated',
                  header: 'Updated',
                  render: (t) => formatDateTime(t.updatedAt, school.timezone),
                },
              ]}
            />
          )}
        </QueryState>
      </Panel>
    </>
  );
}
