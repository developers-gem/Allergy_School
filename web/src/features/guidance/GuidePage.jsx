import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useParams } from 'react-router-dom';
import { GUIDE_SECTIONS, guideSectionsSchema } from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { formatDateTime } from '../../lib/format.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Breadcrumbs,
  Button,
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
import { AiFrame, AiUnavailable, GUIDE_STATUS, StatusTag, useAction } from '../operations/common.jsx';

/** One guide: read it, sort its paragraphs (drafts), approve (nurse) and acknowledge (staff). */
export function GuidePage() {
  const { guideId } = useParams();
  const { school, base } = useSchool();
  const location = useLocation();
  const key = ['guides', school.id, 'guide', guideId];
  const guide = useQuery({
    queryKey: key,
    queryFn: () => api(`/schools/${school.id}/emergency-guides/${guideId}`),
  });
  const aiStatus = /** @type {any} */ (location.state)?.aiStatus;
  return (
    <QueryState query={guide} loading={<Skeleton className="h-64" />}>
      {(g) => (
        <>
          <PageHeader
            title={`Emergency guide: ${g.student.name}`}
            breadcrumbs={
              <Breadcrumbs
                items={[{ label: 'Emergency guides', to: `${base}/guides` }, { label: g.student.name }]}
              />
            }
            description={`Built from plan version ${g.planVersionNumber ?? '—'}.`}
          />
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <StatusTag map={GUIDE_STATUS} value={g.status} />
              {g.approvedAt ? (
                <span className="text-body-sm text-text-muted">
                  Approved by {g.approvedBy ?? 'the nurse'} on {formatDateTime(g.approvedAt, school.timezone)}
                </span>
              ) : null}
            </div>
            {g.planChanged ? (
              <InlineAlert tone="warning" title="The plan has changed">
                A newer plan version was approved after this guide was built. Draft a new guide so staff read
                the current plan.
              </InlineAlert>
            ) : null}
            {aiStatus && aiStatus !== 'succeeded' && g.status === 'draft' ? (
              <AiUnavailable status={aiStatus}>
                Every paragraph starts under “Other plan details”; sort them below.
              </AiUnavailable>
            ) : null}
            <Acknowledge guide={g} queryKey={key} />
            {g.can.edit ? (
              <SectionEditor guide={g} queryKey={key} />
            ) : (
              <GuideSections sections={g.sections} />
            )}
            {g.can.approve ? <Approve guide={g} queryKey={key} /> : null}
            {g.ai && g.can.edit ? (
              <AiFrame run={g.aiRun} timeZone={school.timezone} title="AI section suggestion: not reviewed">
                <GuideSections sections={g.ai.sections} compact />
              </AiFrame>
            ) : null}
            {g.acknowledgements?.length ? (
              <Panel title="Who has read it" padded={false}>
                <DataTable
                  caption="Acknowledgements"
                  rows={g.acknowledgements}
                  rowKey={(r) => r.userId}
                  columns={[
                    { key: 'name', header: 'Staff member', render: (r) => r.name },
                    {
                      key: 'at',
                      header: 'Read',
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

/** @param {{ sections: { title: string, paragraphs: { pid: string, text: string }[] }[], compact?: boolean }} props */
function GuideSections({ sections, compact }) {
  return (
    <div className="flex flex-col gap-4">
      {sections.map((s) =>
        compact ? (
          <section key={s.title}>
            <h4 className="font-semibold">{s.title}</h4>
            <p className="text-body-sm text-text-muted">{s.paragraphs.length} paragraph(s)</p>
          </section>
        ) : (
          <Panel key={s.title} title={s.title}>
            <div className="flex flex-col gap-2">
              {s.paragraphs.map((p) => (
                <p key={p.pid} className="whitespace-pre-wrap">
                  {p.text}
                </p>
              ))}
            </div>
          </Panel>
        ),
      )}
    </div>
  );
}

function SectionEditor({ guide, queryKey }) {
  const { school } = useSchool();
  const qc = useQueryClient();
  const paragraphs = useMemo(() => (guide.plan?.sections ?? []).flatMap((s) => s.paragraphs), [guide.plan]);
  const initial = () =>
    Object.fromEntries(guide.sections.flatMap((s) => s.paragraphs.map((p) => [p.pid, s.title])));
  const [where, setWhere] = useState(initial);
  useEffect(() => setWhere(initial()), [guide.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const { run, busy, errors, error } = useAction();
  const save = async () => {
    const sections = GUIDE_SECTIONS.map((title) => ({
      title,
      paragraphIds: paragraphs
        .filter((p) => (where[p.pid] ?? 'Other plan details') === title)
        .map((p) => p.pid),
    })).filter((s) => s.paragraphIds.length);
    const out = await run(
      guideSectionsSchema,
      { sections },
      (body) => api(`/schools/${school.id}/emergency-guides/${guide.id}/sections`, { method: 'PUT', body }),
      'Sections saved',
    );
    if (out) qc.setQueryData(queryKey, out);
  };
  return (
    <Panel title="Sort the plan into sections">
      <div className="flex flex-col gap-4">
        <p className="text-body-sm text-text-muted">
          Every paragraph of the plan appears exactly once. The words cannot be changed here.
        </p>
        {error ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
        {errors._form || errors.sections ? (
          <InlineAlert tone="danger">{errors._form ?? errors.sections}</InlineAlert>
        ) : null}
        <ol className="flex flex-col gap-3">
          {paragraphs.map((p, i) => (
            <li
              key={p.pid}
              className="flex flex-col gap-2 rounded-md border border-border p-3 sm:flex-row sm:items-start"
            >
              <p className="flex-1 whitespace-pre-wrap">{p.text}</p>
              <Select
                aria-label={`Section for paragraph ${i + 1}`}
                className="sm:w-56"
                value={where[p.pid] ?? 'Other plan details'}
                onChange={(e) => setWhere((w) => ({ ...w, [p.pid]: e.target.value }))}
              >
                {GUIDE_SECTIONS.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </Select>
            </li>
          ))}
        </ol>
        <div>
          <Button variant="secondary" loading={busy} onClick={save}>
            Save sections
          </Button>
        </div>
      </div>
    </Panel>
  );
}

function Approve({ guide, queryKey }) {
  const { school } = useSchool();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const { run, busy, error } = useAction();
  const approve = async () => {
    const out = await run(
      null,
      null,
      () => api(`/schools/${school.id}/emergency-guides/${guide.id}/approve`, { method: 'POST' }),
      'Guide approved',
    );
    if (!out) return;
    qc.setQueryData(queryKey, out);
    await qc.invalidateQueries({ queryKey: ['guides', school.id] });
    setOpen(false);
  };
  return (
    <>
      <div>
        <Button onClick={() => setOpen(true)}>Approve guide</Button>
      </div>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Approve this guide?"
        confirmLabel="Approve"
        loading={busy}
        error={error}
        onConfirm={approve}
      >
        <p>
          Staff who can see this student will be asked to read it. Any earlier approved guide for the student
          is archived. Save your section changes first.
        </p>
      </ConfirmDialog>
    </>
  );
}

function Acknowledge({ guide, queryKey }) {
  const { school } = useSchool();
  const qc = useQueryClient();
  const { run, busy, error } = useAction();
  if (guide.status !== 'approved') return null;
  if (guide.acknowledgedAt)
    return (
      <InlineAlert tone="success">
        You confirmed you read this guide on {formatDateTime(guide.acknowledgedAt, school.timezone)}.
      </InlineAlert>
    );
  if (!guide.can.acknowledge) return null;
  const ack = async () => {
    const out = await run(
      null,
      null,
      () => api(`/schools/${school.id}/emergency-guides/${guide.id}/acknowledge`, { method: 'POST' }),
      'Thank you for reading the guide',
    );
    if (!out) return;
    qc.setQueryData(queryKey, out);
    await qc.invalidateQueries({ queryKey: ['guides', school.id] });
  };
  return (
    <InlineAlert
      tone="warning"
      title="Please read this guide"
      action={
        <Button size="sm" loading={busy} onClick={ack}>
          I have read this guide
        </Button>
      }
    >
      Read every section below, then confirm.
      {error ? <span className="block text-red-700">{error.message}</span> : null}
    </InlineAlert>
  );
}
