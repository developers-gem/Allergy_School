import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useParams } from 'react-router-dom';
import {
  BRIEFING_FOCUS,
  briefingApproveSchema,
  briefingDistributeSchema,
  briefingLabelsSchema,
} from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { formatDateTime, humanize } from '../../lib/format.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Breadcrumbs,
  Button,
  Checkbox,
  ConfirmDialog,
  DataTable,
  InlineAlert,
  PageHeader,
  Panel,
  QueryState,
  Select,
  Skeleton,
  Tag,
} from '../../components/ui/index.js';
import { AiFrame, AiUnavailable, BRIEFING_STATUS, StatusTag, useAction } from '../operations/common.jsx';

const FOCUS_TONE = {
  'Direct role responsibility': 'navy',
  'Shared response awareness': 'teal',
  'Supporting plan context': 'neutral',
  'Role assignment unclear': 'amber',
};

/** One briefing: label (draft), approve (nurse), send to chosen staff, acknowledge (recipient). */
export function BriefingPage() {
  const { briefingId } = useParams();
  const { school, base } = useSchool();
  const location = useLocation();
  const key = ['briefings', school.id, 'one', briefingId];
  const briefing = useQuery({
    queryKey: key,
    queryFn: () => api(`/schools/${school.id}/staff-briefings/${briefingId}`),
  });
  const aiStatus = /** @type {any} */ (location.state)?.aiStatus;
  return (
    <QueryState query={briefing} loading={<Skeleton className="h-64" />}>
      {(b) => (
        <>
          <PageHeader
            title={`Briefing for ${b.targetRole}: ${b.student.name}`}
            breadcrumbs={
              <Breadcrumbs
                items={[{ label: 'Staff briefings', to: `${base}/briefings` }, { label: b.student.name }]}
              />
            }
            description={`From plan version ${b.planVersionNumber ?? '—'}.`}
          />
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <StatusTag map={BRIEFING_STATUS} value={b.status} />
              {b.approvedAt ? (
                <span className="text-body-sm text-text-muted">
                  Approved{b.approvedBy ? ` by ${b.approvedBy}` : ''} on{' '}
                  {formatDateTime(b.approvedAt, school.timezone)}
                </span>
              ) : null}
            </div>
            {b.planChanged ? (
              <InlineAlert tone="warning" title="The plan has changed">
                A newer plan version was approved after this briefing was built. Follow the current plan and
                ask the nurse for an updated briefing.
              </InlineAlert>
            ) : null}
            {aiStatus && aiStatus !== 'succeeded' && b.status === 'draft' ? (
              <AiUnavailable status={aiStatus}>
                Every paragraph starts as “Role assignment unclear”.
              </AiUnavailable>
            ) : null}
            <Acknowledge briefing={b} queryKey={key} />
            {b.can.edit ? (
              <LabelEditor briefing={b} queryKey={key} />
            ) : (
              <Panel title="Briefing">
                <Paragraphs paragraphs={b.paragraphs} />
              </Panel>
            )}
            {b.ai && b.can.edit ? (
              <AiFrame run={b.aiRun} timeZone={school.timezone} title="AI labels: not reviewed">
                <Paragraphs paragraphs={b.ai.paragraphs} />
              </AiFrame>
            ) : null}
            {b.can.approve ? <Approve briefing={b} queryKey={key} /> : null}
            {b.can.distribute ? <Distribute briefing={b} queryKey={key} /> : null}
            {b.recipients?.length ? (
              <Panel title="Recipients" padded={false}>
                <DataTable
                  caption="Recipients"
                  rows={b.recipients}
                  rowKey={(r) => r.userId}
                  columns={[
                    { key: 'name', header: 'Staff member', render: (r) => r.name },
                    {
                      key: 'sent',
                      header: 'Sent',
                      render: (r) => formatDateTime(r.deliveredAt, school.timezone),
                    },
                    {
                      key: 'ack',
                      header: 'Acknowledged',
                      render: (r) =>
                        r.acknowledgedAt ? (
                          formatDateTime(r.acknowledgedAt, school.timezone)
                        ) : (
                          <Tag tone="amber">Not yet</Tag>
                        ),
                    },
                  ]}
                />
              </Panel>
            ) : null}
          </div>
        </>
      )}
    </QueryState>
  );
}

function Paragraphs({ paragraphs }) {
  return (
    <ul className="flex flex-col gap-3">
      {paragraphs.map((p) => (
        <li key={p.pid} className="flex flex-col gap-1">
          <Tag tone={/** @type {any} */ (FOCUS_TONE[p.focus] ?? 'neutral')} className="self-start">
            {p.focus}
          </Tag>
          <p className="whitespace-pre-wrap">{p.text}</p>
        </li>
      ))}
    </ul>
  );
}

function LabelEditor({ briefing, queryKey }) {
  const { school } = useSchool();
  const qc = useQueryClient();
  const initial = () => Object.fromEntries(briefing.paragraphs.map((p) => [p.pid, p.focus]));
  const [focus, setFocus] = useState(initial);
  useEffect(() => setFocus(initial()), [briefing.id, briefing.status]); // eslint-disable-line react-hooks/exhaustive-deps
  const { run, busy, error } = useAction();
  const save = async () => {
    const out = await run(
      briefingLabelsSchema,
      { paragraphs: briefing.paragraphs.map((p) => ({ id: p.pid, focus: focus[p.pid] })) },
      (body) => api(`/schools/${school.id}/staff-briefings/${briefing.id}/labels`, { method: 'PUT', body }),
      'Labels saved',
    );
    if (out) qc.setQueryData(queryKey, out);
  };
  return (
    <Panel title={`How each paragraph applies to ${briefing.targetRole}`}>
      <div className="flex flex-col gap-4">
        <p className="text-body-sm text-text-muted">
          The words come from the approved plan and cannot be changed here.
        </p>
        {error ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
        <ol className="flex flex-col gap-3">
          {briefing.paragraphs.map((p, i) => (
            <li
              key={p.pid}
              className="flex flex-col gap-2 rounded-md border border-border p-3 sm:flex-row sm:items-start"
            >
              <p className="flex-1 whitespace-pre-wrap">{p.text}</p>
              <Select
                aria-label={`Label for paragraph ${i + 1}`}
                className="sm:w-64"
                value={focus[p.pid]}
                onChange={(e) => setFocus((f) => ({ ...f, [p.pid]: e.target.value }))}
              >
                {BRIEFING_FOCUS.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </Select>
            </li>
          ))}
        </ol>
        <div>
          <Button variant="secondary" loading={busy} onClick={save}>
            Save labels
          </Button>
        </div>
      </div>
    </Panel>
  );
}

function Approve({ briefing, queryKey }) {
  const { school } = useSchool();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const { run, busy, errors, error } = useAction();
  const approve = async () => {
    const out = await run(
      briefingApproveSchema,
      { confirmedNurse: confirmed || undefined },
      (body) => api(`/schools/${school.id}/staff-briefings/${briefing.id}/approve`, { method: 'POST', body }),
      'Briefing approved',
    );
    if (!out) return;
    qc.setQueryData(queryKey, out);
    await qc.invalidateQueries({ queryKey: ['briefings', school.id] });
    setOpen(false);
  };
  return (
    <>
      <div>
        <Button onClick={() => setOpen(true)}>Approve briefing</Button>
      </div>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Approve this briefing?"
        confirmLabel="Approve"
        loading={busy}
        error={errors.confirmedNurse ? null : error}
        onConfirm={approve}
      >
        <div className="flex flex-col gap-3">
          <p>Once approved, the labels are locked. Save any label changes first.</p>
          <Checkbox
            label="I am the school nurse and I checked every paragraph and label."
            checked={confirmed}
            onCheckedChange={setConfirmed}
          />
          {errors.confirmedNurse ? (
            <InlineAlert tone="danger">Confirm the check to approve.</InlineAlert>
          ) : null}
        </div>
      </ConfirmDialog>
    </>
  );
}

function Distribute({ briefing, queryKey }) {
  const { school } = useSchool();
  const qc = useQueryClient();
  const people = useQuery({
    queryKey: ['briefings', school.id, 'recipients'],
    queryFn: () => api(`/schools/${school.id}/staff-briefings/recipients`),
  });
  const already = new Set((briefing.recipients ?? []).map((r) => r.userId));
  const [chosen, setChosen] = useState(/** @type {Set<string>} */ (new Set()));
  const { run, busy, errors, error } = useAction();
  const send = async () => {
    const out = await run(
      briefingDistributeSchema,
      { userIds: [...chosen] },
      (body) =>
        api(`/schools/${school.id}/staff-briefings/${briefing.id}/distribute`, { method: 'POST', body }),
      'Briefing sent',
    );
    if (!out) return;
    qc.setQueryData(queryKey, out);
    setChosen(new Set());
    await qc.invalidateQueries({ queryKey: ['briefings', school.id] });
  };
  const available = (people.data ?? []).filter((p) => !already.has(p.userId));
  return (
    <Panel title="Send to staff">
      <div className="flex flex-col gap-3">
        <p className="text-body-sm text-text-muted">
          Choose who receives this briefing. People who cannot usually see this student’s plan will see only
          these paragraphs, because you chose to share them.
        </p>
        {error && !errors.userIds ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
        {errors.userIds ? <InlineAlert tone="danger">Choose at least one person.</InlineAlert> : null}
        {available.length ? (
          <fieldset className="flex flex-col gap-2">
            <legend className="sr-only">Recipients</legend>
            {available.map((p) => (
              <Checkbox
                key={p.userId}
                label={p.name}
                description={[p.title, p.roles.map(humanize).join(', ')].filter(Boolean).join(' · ')}
                checked={chosen.has(p.userId)}
                onCheckedChange={(v) =>
                  setChosen((s) => {
                    const n = new Set(s);
                    if (v) n.add(p.userId);
                    else n.delete(p.userId);
                    return n;
                  })
                }
              />
            ))}
          </fieldset>
        ) : (
          <p className="text-body-sm">
            {people.isPending ? 'Loading staff…' : 'Everyone who can receive it already has it.'}
          </p>
        )}
        <div>
          <Button loading={busy} disabled={!chosen.size} onClick={send}>
            Send briefing
          </Button>
        </div>
      </div>
    </Panel>
  );
}

function Acknowledge({ briefing, queryKey }) {
  const { school } = useSchool();
  const qc = useQueryClient();
  const { run, busy, error } = useAction();
  if (briefing.acknowledgedAt)
    return (
      <InlineAlert tone="success">
        You acknowledged this briefing on {formatDateTime(briefing.acknowledgedAt, school.timezone)}.
      </InlineAlert>
    );
  if (!briefing.can.acknowledge) return null;
  const ack = async () => {
    const out = await run(
      null,
      null,
      () => api(`/schools/${school.id}/staff-briefings/${briefing.id}/acknowledge`, { method: 'POST' }),
      'Briefing acknowledged',
    );
    if (!out) return;
    qc.setQueryData(queryKey, out);
    await qc.invalidateQueries({ queryKey: ['briefings', school.id] });
  };
  return (
    <InlineAlert
      tone="warning"
      title="Please read this briefing"
      action={
        <Button size="sm" loading={busy} onClick={ack}>
          I have read this briefing
        </Button>
      }
    >
      Read each paragraph, then confirm.
      {error ? <span className="block text-red-700">{error.message}</span> : null}
    </InlineAlert>
  );
}
