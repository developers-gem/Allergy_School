import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlarmClock, CalendarPlus } from 'lucide-react';
import { drillCancelSchema, drillCreateSchema, drillRecordSchema } from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { serverFieldErrors, validate } from '../../lib/forms.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Button,
  ConfirmDialog,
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
  useToast,
} from '../../components/ui/index.js';
import { useStructure } from '../people/hooks.js';
import { DRILL_STATUS } from './labels.js';

const todayIso = () => new Date().toISOString().slice(0, 10);

/** Emergency drills per class: schedule, record (duration, participants, notes) or cancel. */
export function DrillsPage() {
  const { school, can } = useSchool();
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [scheduling, setScheduling] = useState(false);
  const [recording, setRecording] = useState(/** @type {any} */ (null));
  const [cancelling, setCancelling] = useState(/** @type {any} */ (null));
  const manage = can('drill.manage');
  const query = { status: status || undefined, page, limit: 25 };
  const list = useQuery({
    queryKey: ['drills', school.id, query],
    queryFn: () => api(`/schools/${school.id}/drills`, { query, raw: true }),
    placeholderData: (prev) => prev,
  });
  return (
    <>
      <PageHeader
        title="Emergency drills"
        description="Practise the allergy emergency response with each class and record how it went."
        actions={
          manage ? (
            <Button icon={CalendarPlus} onClick={() => setScheduling(true)}>
              Schedule a drill
            </Button>
          ) : null
        }
      />
      <Panel padded={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-border px-4 py-3">
          <FormField label="Status">
            <Select
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All</option>
              {Object.entries(DRILL_STATUS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </Select>
          </FormField>
        </div>
        <QueryState
          query={list}
          loading={<TableSkeleton label="Loading drills" />}
          empty={(d) => d.data.length === 0}
          emptyState={<EmptyState icon={AlarmClock} title="No drills here" />}
        >
          {(d) => (
            <>
              <DataTable
                caption="Emergency drills"
                rows={d.data}
                columns={[
                  { key: 'class', header: 'Class', render: (r) => r.classroom.name },
                  { key: 'date', header: 'Scheduled for', render: (r) => r.scheduledFor },
                  { key: 'scenario', header: 'Scenario', render: (r) => r.scenario },
                  {
                    key: 'status',
                    header: 'Status',
                    render: (r) => (
                      <Tag tone={/** @type {any} */ (DRILL_STATUS[r.status].tone)}>
                        {DRILL_STATUS[r.status].label}
                      </Tag>
                    ),
                  },
                  {
                    key: 'result',
                    header: 'Result',
                    render: (r) =>
                      r.status === 'completed'
                        ? `${r.completedOn} · ${r.durationMinutes} min · ${r.participantCount} taking part`
                        : r.status === 'cancelled'
                          ? r.cancelledReason
                          : '—',
                  },
                  {
                    key: 'actions',
                    header: <span className="sr-only">Actions</span>,
                    render: (r) =>
                      manage && (r.status === 'scheduled' || r.status === 'overdue') ? (
                        <div className="flex gap-1">
                          <Button size="sm" variant="secondary" onClick={() => setRecording(r)}>
                            Record
                            <span className="sr-only">
                              : {r.classroom.name}, {r.scheduledFor}
                            </span>
                          </Button>
                          <Button size="sm" variant="tertiary" onClick={() => setCancelling(r)}>
                            Cancel
                            <span className="sr-only">
                              : {r.classroom.name}, {r.scheduledFor}
                            </span>
                          </Button>
                        </div>
                      ) : null,
                  },
                ]}
              />
              <Pagination meta={d.meta} onPage={setPage} noun="drills" />
            </>
          )}
        </QueryState>
      </Panel>
      {manage ? (
        <>
          <ScheduleDrawer open={scheduling} onOpenChange={setScheduling} />
          <RecordDrawer drill={recording} onClose={() => setRecording(null)} />
          <CancelDialog drill={cancelling} onClose={() => setCancelling(null)} />
        </>
      ) : null}
    </>
  );
}

function useDrillAction() {
  const { school } = useSchool();
  const qc = useQueryClient();
  const toast = useToast();
  const [errors, setErrors] = useState(/** @type {Record<string,string>} */ ({}));
  const [error, setError] = useState(/** @type {any} */ (null));
  const [busy, setBusy] = useState(false);
  const submit = async (schema, values, path, done, message) => {
    const v = validate(schema, values);
    setErrors(v.errors ?? {});
    if (!v.ok) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/schools/${school.id}${path}`, { method: 'POST', body: v.data });
      await qc.invalidateQueries({ queryKey: ['drills', school.id] });
      toast(message);
      done();
    } catch (e) {
      setErrors(serverFieldErrors(e));
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return { errors, error, busy, submit };
}

function ScheduleDrawer({ open, onOpenChange }) {
  const { school } = useSchool();
  const rooms = useStructure(school.id, 'classrooms', open);
  const [classroomId, setClassroomId] = useState('');
  const [scheduledFor, setScheduledFor] = useState('');
  const [scenario, setScenario] = useState('');
  const { errors, error, busy, submit } = useDrillAction();
  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      title="Schedule a drill"
      footer={
        <Button
          loading={busy}
          onClick={() =>
            submit(
              drillCreateSchema,
              { classroomId, scheduledFor, scenario },
              '/drills',
              () => onOpenChange(false),
              'Drill scheduled',
            )
          }
        >
          Schedule
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        {error ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
        <FormField label="Class" required error={errors.classroomId}>
          <Select value={classroomId} onChange={(e) => setClassroomId(e.target.value)}>
            <option value="">Choose a class</option>
            {(rooms.data ?? []).map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Date" required error={errors.scheduledFor}>
          <TextInput type="date" value={scheduledFor} onChange={(e) => setScheduledFor(e.target.value)} />
        </FormField>
        <FormField
          label="Scenario"
          required
          error={errors.scenario}
          hint="For example: allergy response at lunch."
        >
          <TextInput value={scenario} maxLength={200} onChange={(e) => setScenario(e.target.value)} />
        </FormField>
      </div>
    </Drawer>
  );
}

function RecordDrawer({ drill, onClose }) {
  const [completedOn, setCompletedOn] = useState(todayIso());
  const [duration, setDuration] = useState('');
  const [participants, setParticipants] = useState('');
  const [notes, setNotes] = useState('');
  const { errors, error, busy, submit } = useDrillAction();
  return (
    <Drawer
      open={Boolean(drill)}
      onOpenChange={(o) => (o ? null : onClose())}
      title="Record a drill"
      description={drill ? `${drill.classroom.name} · ${drill.scenario}` : undefined}
      footer={
        <Button
          loading={busy}
          onClick={() =>
            submit(
              drillRecordSchema,
              {
                completedOn,
                durationMinutes: duration === '' ? NaN : Number(duration),
                participantCount: participants === '' ? NaN : Number(participants),
                notes,
              },
              `/drills/${drill.id}/record`,
              onClose,
              'Drill recorded',
            )
          }
        >
          Save record
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        {error ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
        <FormField label="Date held" required error={errors.completedOn}>
          <TextInput type="date" value={completedOn} onChange={(e) => setCompletedOn(e.target.value)} />
        </FormField>
        <FormField label="Duration in minutes" required error={errors.durationMinutes}>
          <TextInput
            type="number"
            min={1}
            max={240}
            value={duration}
            onChange={(e) => setDuration(e.target.value)}
          />
        </FormField>
        <FormField label="People taking part" required error={errors.participantCount}>
          <TextInput
            type="number"
            min={0}
            max={5000}
            value={participants}
            onChange={(e) => setParticipants(e.target.value)}
          />
        </FormField>
        <FormField label="Notes" error={errors.notes} hint="What went well, what to practise again.">
          <TextArea rows={4} value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} />
        </FormField>
      </div>
    </Drawer>
  );
}

function CancelDialog({ drill, onClose }) {
  const [reason, setReason] = useState('');
  const { errors, error, busy, submit } = useDrillAction();
  return (
    <ConfirmDialog
      open={Boolean(drill)}
      onOpenChange={(o) => (o ? null : onClose())}
      title="Cancel this drill?"
      confirmLabel="Cancel drill"
      tone="danger"
      loading={busy}
      error={error}
      onConfirm={() =>
        submit(drillCancelSchema, { reason }, `/drills/${drill.id}/cancel`, onClose, 'Drill cancelled')
      }
    >
      <FormField label="Reason" required error={errors.reason}>
        <TextArea value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
      </FormField>
    </ConfirmDialog>
  );
}
