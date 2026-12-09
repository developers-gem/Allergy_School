import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardPlus, Siren } from 'lucide-react';
import { INCIDENT_CATEGORIES, incidentCreateSchema } from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { formatDateTime, personName } from '../../lib/format.js';
import { serverFieldErrors, validate } from '../../lib/forms.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Button,
  DataTable,
  Drawer,
  EmptyState,
  FormField,
  InlineAlert,
  PageHeader,
  Pagination,
  Panel,
  QueryState,
  Select,
  TableSkeleton,
  Tag,
  TextArea,
  TextInput,
} from '../../components/ui/index.js';
import { INCIDENT_CATEGORY_LABEL, INCIDENT_STATUS, localInputValue } from './labels.js';
import { EmergencyStudentSearch, StartEmergencyDrawer } from './StartEmergency.jsx';

/** Incidents: active emergencies first, then reports waiting for the nurse, then signed records. */
export function IncidentsPage() {
  const { school, base, can } = useSchool();
  const navigate = useNavigate();
  const [status, setStatus] = useState('');
  const [category, setCategory] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [starting, setStarting] = useState(false);
  const [reporting, setReporting] = useState(false);
  const query = {
    status: status || undefined,
    category: category || undefined,
    from: from || undefined,
    to: to || undefined,
    page,
    limit: 25,
  };
  const list = useQuery({
    queryKey: ['incidents', school.id, 'list', query],
    queryFn: () => api(`/schools/${school.id}/incidents`, { query, raw: true }),
    placeholderData: (prev) => prev,
  });
  const filter = (set) => (e) => {
    set(e.target.value);
    setPage(1);
  };
  const open = (i) =>
    navigate(i.status === 'active' ? `${base}/emergency/${i.id}` : `${base}/incidents/${i.id}`);
  return (
    <>
      <PageHeader
        title="Incidents"
        description={
          can('incident.review')
            ? 'Emergencies and reported incidents. Reports become official records only when a nurse signs them.'
            : 'Emergencies and incidents you started or recorded steps in.'
        }
        actions={
          <>
            <Button variant="secondary" icon={ClipboardPlus} onClick={() => setReporting(true)}>
              Report an incident
            </Button>
            <Button variant="danger" icon={Siren} onClick={() => setStarting(true)}>
              Start emergency mode
            </Button>
          </>
        }
      />
      <Panel padded={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-border px-4 py-3">
          <FormField label="Status">
            <Select value={status} onChange={filter(setStatus)}>
              <option value="">All</option>
              {Object.entries(INCIDENT_STATUS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label="Category">
            <Select value={category} onChange={filter(setCategory)}>
              <option value="">All</option>
              {INCIDENT_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {INCIDENT_CATEGORY_LABEL[c]}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label="From">
            <TextInput type="date" value={from} onChange={filter(setFrom)} />
          </FormField>
          <FormField label="To">
            <TextInput type="date" value={to} onChange={filter(setTo)} />
          </FormField>
        </div>
        <QueryState
          query={list}
          loading={<TableSkeleton label="Loading incidents" />}
          empty={(d) => d.data.length === 0}
          emptyState={<EmptyState icon={Siren} title="No incidents here" />}
        >
          {(d) => (
            <>
              <DataTable
                caption="Incidents"
                rows={d.data}
                rowLabel={(i) =>
                  `Open ${i.reference} about ${i.student ? personName(i.student) : 'a student'}`
                }
                onRowClick={open}
                columns={[
                  {
                    key: 'reference',
                    header: 'Reference',
                    render: (i) => <span className="font-mono">{i.reference}</span>,
                  },
                  {
                    key: 'student',
                    header: 'Student',
                    render: (i) => (i.student ? personName(i.student) : '—'),
                  },
                  { key: 'category', header: 'Category', render: (i) => INCIDENT_CATEGORY_LABEL[i.category] },
                  {
                    key: 'when',
                    header: 'Occurred',
                    render: (i) => formatDateTime(i.occurredAt, school.timezone),
                  },
                  { key: 'by', header: 'Started by', render: (i) => i.startedBy.name },
                  {
                    key: 'status',
                    header: 'Status',
                    render: (i) => (
                      <Tag tone={/** @type {any} */ (INCIDENT_STATUS[i.status].tone)}>
                        {INCIDENT_STATUS[i.status].label}
                      </Tag>
                    ),
                  },
                ]}
              />
              <Pagination meta={d.meta} onPage={setPage} noun="incidents" />
            </>
          )}
        </QueryState>
      </Panel>
      <StartEmergencyDrawer open={starting} onOpenChange={setStarting} />
      <ReportIncidentDrawer open={reporting} onOpenChange={setReporting} />
    </>
  );
}

/** Report something after the fact (for example a near miss), without emergency mode. */
function ReportIncidentDrawer({ open, onOpenChange }) {
  const { school, base } = useSchool();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [student, setStudent] = useState(/** @type {any} */ (null));
  const [category, setCategory] = useState('near_miss');
  const [occurredAt, setOccurredAt] = useState(localInputValue());
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');
  const [errors, setErrors] = useState(/** @type {Record<string,string>} */ ({}));
  const [error, setError] = useState(/** @type {any} */ (null));
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const when = occurredAt ? new Date(occurredAt) : null;
    const v = validate(incidentCreateSchema, {
      studentId: student?.id ?? '',
      category,
      occurredAt: when && !Number.isNaN(when.getTime()) ? when.toISOString() : '',
      location: location.trim(),
      description,
    });
    setErrors(v.errors ?? {});
    if (!v.ok) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api(`/schools/${school.id}/incidents`, { method: 'POST', body: v.data });
      await qc.invalidateQueries({ queryKey: ['incidents', school.id] });
      navigate(`${base}/incidents/${r.id}`);
    } catch (e) {
      setErrors(serverFieldErrors(e));
      setError(e);
      setBusy(false);
    }
  };
  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      title="Report an incident"
      description="For something that already happened, such as a near miss. The nurse reviews it and writes the report."
      footer={
        <Button loading={busy} onClick={submit}>
          Send report
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        {error ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
        {student ? (
          <div className="flex items-center justify-between gap-2 rounded-md border border-border p-3">
            <span>
              Child: <span className="font-semibold">{personName(student)}</span>
            </span>
            <Button variant="tertiary" size="sm" onClick={() => setStudent(null)}>
              Change
            </Button>
          </div>
        ) : (
          <>
            <EmergencyStudentSearch
              label="Child’s name"
              actionLabel={(s) => `Choose ${personName(s)}`}
              onPick={setStudent}
            />
            {errors.studentId ? <p className="text-body-sm text-red-700">Choose the child.</p> : null}
          </>
        )}
        <FormField label="Category" required>
          <Select value={category} onChange={(e) => setCategory(e.target.value)}>
            {INCIDENT_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {INCIDENT_CATEGORY_LABEL[c]}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="When it happened" required error={errors.occurredAt}>
          <TextInput
            type="datetime-local"
            value={occurredAt}
            onChange={(e) => setOccurredAt(e.target.value)}
          />
        </FormField>
        <FormField label="Where (optional)">
          <TextInput value={location} maxLength={200} onChange={(e) => setLocation(e.target.value)} />
        </FormField>
        <FormField
          label="What happened"
          required
          error={errors.description}
          hint="Facts only: what you saw and did. Do not guess the cause or how serious it was."
        >
          <TextArea
            rows={6}
            value={description}
            maxLength={4000}
            onChange={(e) => setDescription(e.target.value)}
          />
        </FormField>
      </div>
    </Drawer>
  );
}
