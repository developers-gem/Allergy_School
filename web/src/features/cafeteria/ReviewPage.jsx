import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ClipboardList } from 'lucide-react';
import {
  CAFETERIA_DECISION_LABELS,
  CAFETERIA_DECISIONS,
  decisionInputSchema,
  reviewConfirmSchema,
} from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { formatDateTime, humanize } from '../../lib/format.js';
import { serverFieldErrors, validate } from '../../lib/forms.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Breadcrumbs,
  Button,
  ButtonLink,
  Checkbox,
  DataTable,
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
import { FileList } from '../clinical/FileUploader.jsx';
import { AIDraftFrame } from './AIDraftFrame.jsx';
import { cafKeys, newIdempotencyKey, useDecision, useRefreshCafeteria, useReview } from './hooks.js';
import { DecisionChip, MATCH_KIND_LABEL, MATCH_SOURCE_LABEL } from './labels.jsx';

const STATUS_LABEL = {
  ready_for_review: 'Needs confirmation',
  confirmed: 'Ready for decision',
  decided: 'Decided',
  escalated: 'Escalated to nurse',
};

/** All label reviews, newest first. */
export function ReviewsPage() {
  const { school, base } = useSchool();
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const query = { status: status || undefined, page, limit: 25 };
  const list = useQuery({
    queryKey: cafKeys.reviews(school.id, query),
    queryFn: () => api(`/schools/${school.id}/cafeteria/reviews`, { query, raw: true }),
    placeholderData: (prev) => prev,
  });
  return (
    <>
      <PageHeader
        title="Label reviews"
        description="Every label checked by the cafeteria, with its decision."
        actions={<ButtonLink to={`${base}/cafeteria/labels/new`}>Review a label</ButtonLink>}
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
              {Object.entries(STATUS_LABEL).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </Select>
          </FormField>
        </div>
        <QueryState
          query={list}
          loading={<TableSkeleton label="Loading reviews" />}
          empty={(d) => d.data.length === 0}
          emptyState={<EmptyState icon={ClipboardList} title="No label reviews yet" />}
        >
          {(d) => (
            <>
              <DataTable
                caption="Label reviews"
                rows={d.data}
                columns={[
                  {
                    key: 'when',
                    header: 'Started',
                    render: (r) => (
                      <Link className="underline" to={`${base}/cafeteria/reviews/${r.id}`}>
                        {formatDateTime(r.createdAt, school.timezone)}
                      </Link>
                    ),
                  },
                  { key: 'product', header: 'Product', render: (r) => r.confirmed?.productName || '—' },
                  {
                    key: 'matches',
                    header: 'Matches',
                    render: (r) => (r.confirmed ? r.matches.length : '—'),
                  },
                  { key: 'status', header: 'Status', render: (r) => <Tag>{STATUS_LABEL[r.status]}</Tag> },
                ]}
              />
              <Pagination meta={d.meta} onPage={setPage} noun="reviews" />
            </>
          )}
        </QueryState>
      </Panel>
    </>
  );
}

/** One label: AI draft (if any) → a person confirms the text → matches → decision. */
export function ReviewPage() {
  const { reviewId } = useParams();
  const { school, base } = useSchool();
  const review = useReview(school.id, reviewId);
  return (
    <>
      <PageHeader
        title="Label review"
        breadcrumbs={
          <Breadcrumbs
            items={[
              { label: 'Cafeteria', to: `${base}/cafeteria` },
              { label: 'Label reviews', to: `${base}/cafeteria/reviews` },
              { label: 'Label review' },
            ]}
          />
        }
      />
      <QueryState query={review} loading={<TableSkeleton rows={6} label="Loading review" />}>
        {(r) => <ReviewBody review={r} />}
      </QueryState>
    </>
  );
}

function ReviewBody({ review: r }) {
  const { school, can } = useSchool();
  const locked = r.status === 'decided' || r.status === 'escalated';
  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <div className="flex flex-col gap-6">
        <Panel title="Label">
          <dl className="flex flex-col gap-2 text-body-sm">
            <div>
              <dt className="font-medium text-text-muted">Added as</dt>
              <dd>{humanize(r.label?.source ?? '')}</dd>
            </div>
            {r.label?.productName || r.label?.brand ? (
              <div>
                <dt className="font-medium text-text-muted">Product</dt>
                <dd>{[r.label.productName, r.label.brand].filter(Boolean).join(' · ')}</dd>
              </div>
            ) : null}
            {r.label?.rawText ? (
              <div>
                <dt className="font-medium text-text-muted">Text as submitted</dt>
                <dd className="whitespace-pre-wrap">{r.label.rawText}</dd>
              </div>
            ) : null}
          </dl>
          {r.label?.imageFileId ? (
            <div className="mt-3">
              <FileList schoolId={school.id} files={[{ id: r.label.imageFileId, filename: 'Label photo' }]} />
            </div>
          ) : null}
        </Panel>
        {!locked ? <AIDraftFrame draft={r.aiDraft} run={r.aiRun} timeZone={school.timezone} /> : null}
      </div>
      <div className="flex flex-col gap-6">
        {locked ? <ConfirmedSummary review={r} /> : <ConfirmForm review={r} />}
        {r.confirmed ? <Matches review={r} /> : null}
        {r.status === 'confirmed' && can('cafeteria.decide') ? <DecisionForm review={r} /> : null}
        {locked ? <DecisionSummary decisionId={r.decisionId} /> : null}
      </div>
    </div>
  );
}

const fromReview = (r) => ({
  productName: r.confirmed?.productName ?? r.label?.productName ?? '',
  ingredientsText:
    r.confirmed?.ingredientsText ?? (r.label?.source === 'photo' ? '' : (r.label?.rawText ?? '')),
  allergenStatement: r.confirmed?.allergenStatement ?? '',
  readable: r.confirmed?.readable ?? false,
  acknowledgedAiDraft: r.confirmed?.acknowledgedAiDraft ?? false,
});

function ConfirmForm({ review: r }) {
  const { school } = useSchool();
  const toast = useToast();
  const refresh = useRefreshCafeteria(school.id);
  const [v, setV] = useState(() => fromReview(r));
  const [errors, setErrors] = useState(/** @type {Record<string,string>} */ ({}));
  const [error, setError] = useState(/** @type {any} */ (null));
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setV((p) => ({ ...p, [k]: e.target.value }));
  useEffect(() => setV(fromReview(r)), [r]);

  const copyDraft = (d) =>
    setV((p) => ({
      ...p,
      productName: p.productName || d.productName || '',
      ingredientsText: d.ingredients || p.ingredientsText,
      allergenStatement: d.allergenStatement || p.allergenStatement,
    }));

  const submit = async (e) => {
    e.preventDefault();
    const res = validate(reviewConfirmSchema, v);
    const errs = { ...(res.errors ?? {}) };
    if (r.aiDraft && !v.acknowledgedAiDraft)
      errs.acknowledgedAiDraft = 'Confirm that you checked the AI draft.';
    setErrors(errs);
    if (!res.ok || Object.keys(errs).length) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/schools/${school.id}/cafeteria/reviews/${r.id}/confirm`, {
        method: 'POST',
        body: res.data,
      });
      await refresh();
      toast('Ingredients confirmed and checked against verified allergies');
    } catch (err) {
      setErrors(serverFieldErrors(err));
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel title={r.confirmed ? 'Confirmed ingredients' : 'Confirm the ingredients'}>
      {r.aiDraft ? (
        <div className="mb-4">
          <Button type="button" variant="secondary" size="sm" onClick={() => copyDraft(r.aiDraft)}>
            Copy AI draft into the form
          </Button>
        </div>
      ) : null}
      <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
        {error ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
        <p className="text-body-sm text-text-muted">
          Type or correct the ingredients exactly as they appear on the label. Only this confirmed text is
          checked against students&apos; verified allergies.
        </p>
        <FormField label="Product name" error={errors.productName}>
          <TextInput value={v.productName} maxLength={200} onChange={set('productName')} />
        </FormField>
        <FormField label="Ingredients" required error={errors.ingredientsText}>
          <TextArea value={v.ingredientsText} rows={6} maxLength={12000} onChange={set('ingredientsText')} />
        </FormField>
        <FormField
          label="Allergen statement"
          hint="“Contains…”, “May contain…”, shared equipment or facility statements."
          error={errors.allergenStatement}
        >
          <TextArea
            value={v.allergenStatement}
            rows={3}
            maxLength={4000}
            onChange={set('allergenStatement')}
          />
        </FormField>
        <Checkbox
          label="I read the whole label and it was legible"
          description="Leave unticked if any part was missing, blurred or cut off."
          checked={v.readable}
          onCheckedChange={(c) => setV((p) => ({ ...p, readable: c === true }))}
        />
        {r.aiDraft ? (
          <div className="flex flex-col gap-1">
            <Checkbox
              label="I checked the AI draft against the label"
              checked={v.acknowledgedAiDraft}
              onCheckedChange={(c) => setV((p) => ({ ...p, acknowledgedAiDraft: c === true }))}
            />
            {errors.acknowledgedAiDraft ? (
              <p className="text-body-sm font-medium text-red-700">{errors.acknowledgedAiDraft}</p>
            ) : null}
          </div>
        ) : null}
        <div>
          <Button type="submit" loading={busy}>
            {r.confirmed ? 'Update and check again' : 'Confirm and check allergies'}
          </Button>
        </div>
      </form>
    </Panel>
  );
}

function ConfirmedSummary({ review: r }) {
  const { school } = useSchool();
  return (
    <Panel title="Confirmed ingredients">
      <dl className="flex flex-col gap-2 text-body-sm">
        <div>
          <dt className="font-medium text-text-muted">Product</dt>
          <dd>{r.confirmed.productName || '—'}</dd>
        </div>
        <div>
          <dt className="font-medium text-text-muted">Ingredients</dt>
          <dd className="whitespace-pre-wrap">{r.confirmed.ingredientsText}</dd>
        </div>
        <div>
          <dt className="font-medium text-text-muted">Allergen statement</dt>
          <dd className="whitespace-pre-wrap">{r.confirmed.allergenStatement || '—'}</dd>
        </div>
        <div>
          <dt className="font-medium text-text-muted">Label legible</dt>
          <dd>{r.confirmed.readable ? 'Yes' : 'No'}</dd>
        </div>
        <div>
          <dt className="font-medium text-text-muted">Confirmed</dt>
          <dd>
            {formatDateTime(r.confirmed.confirmedAt, school.timezone)}
            {r.aiRun?.status === 'succeeded' ? ' · AI draft was checked' : ''}
          </dd>
        </div>
      </dl>
    </Panel>
  );
}

function Matches({ review: r }) {
  return (
    <Panel title="Allergy check">
      {r.matches.length === 0 ? (
        <InlineAlert tone="info" title="No verified allergy matched the confirmed text">
          This is not a guarantee. Only verified allergies on record are checked, and labels can be
          incomplete.
        </InlineAlert>
      ) : (
        <>
          <InlineAlert
            tone="danger"
            title={`${r.matches.length} possible allergen match${r.matches.length === 1 ? '' : 'es'}`}
          >
            Do not serve this item to these students until the outcome is recorded.
          </InlineAlert>
          <ul className="mt-3 flex flex-col gap-2">
            {r.matches.map((m) => (
              <li key={`${m.studentId}-${m.allergen}`} className="rounded-md border border-border p-3">
                <p className="font-semibold">
                  {m.displayName}
                  {m.classroom ? <span className="font-normal text-text-muted"> · {m.classroom}</span> : null}
                </p>
                <p>
                  <span className="font-medium">{m.allergen}</span>: {MATCH_KIND_LABEL[m.kind]} (“{m.term}”)
                </p>
                <p className="text-body-sm text-text-muted">{m.evidenceText}</p>
                <p className="text-body-sm text-text-muted">Found by: {MATCH_SOURCE_LABEL[m.source]}</p>
              </li>
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}

function DecisionForm({ review: r }) {
  const { school } = useSchool();
  const toast = useToast();
  const refresh = useRefreshCafeteria(school.id);
  const [decision, setDecision] = useState('');
  const [notes, setNotes] = useState('');
  // One key per intended decision: a retry after a network error never records a second one.
  const [key, setKey] = useState(newIdempotencyKey);
  const [errors, setErrors] = useState(/** @type {Record<string,string>} */ ({}));
  const [error, setError] = useState(/** @type {any} */ (null));
  const [busy, setBusy] = useState(false);
  const noneBlocked = r.matches.length > 0 || !r.confirmed.readable;

  const choose = (d) => {
    if (d !== decision) setKey(newIdempotencyKey());
    setDecision(d);
  };

  const submit = async (e) => {
    e.preventDefault();
    const res = validate(decisionInputSchema, { decision, notes, idempotencyKey: key });
    setErrors(res.errors ?? {});
    if (!res.ok) return;
    setBusy(true);
    setError(null);
    try {
      const d = await api(`/schools/${school.id}/cafeteria/reviews/${r.id}/decision`, {
        method: 'POST',
        body: res.data,
      });
      await refresh();
      toast(`Decision recorded: ${d.reference}`);
    } catch (err) {
      setErrors(serverFieldErrors(err));
      setError(err);
      setBusy(false);
    }
  };

  return (
    <Panel title="Record the outcome">
      <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
        {error ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
        <fieldset className="flex flex-col gap-2" aria-describedby="decision-help">
          <legend className="mb-1 font-semibold">Outcome</legend>
          <p id="decision-help" className="text-body-sm text-text-muted">
            Your decision is recorded with a reference and cannot be changed afterwards.
          </p>
          {CAFETERIA_DECISIONS.map((d) => {
            const disabled = d === 'no_allergen_identified' && noneBlocked;
            return (
              <label key={d} className={`flex items-start gap-2 ${disabled ? 'text-text-subtle' : ''}`}>
                <input
                  type="radio"
                  name="decision"
                  value={d}
                  checked={decision === d}
                  disabled={disabled}
                  onChange={() => choose(d)}
                  className="mt-1"
                />
                <span>
                  {CAFETERIA_DECISION_LABELS[d]}
                  {disabled ? (
                    <span className="block text-body-sm">
                      {r.matches.length
                        ? 'Not available: allergen matches were found.'
                        : 'Not available: the label was not fully legible.'}
                    </span>
                  ) : null}
                </span>
              </label>
            );
          })}
          {errors.decision ? (
            <p className="text-body-sm font-medium text-red-700">Choose an outcome.</p>
          ) : null}
        </fieldset>
        <FormField
          label="Notes"
          hint={decision === 'escalated_to_nurse' ? 'Tell the nurse what to check.' : undefined}
          error={errors.notes}
        >
          <TextArea value={notes} maxLength={1000} onChange={(e) => setNotes(e.target.value)} />
        </FormField>
        <div>
          <Button type="submit" loading={busy}>
            {decision === 'escalated_to_nurse' ? 'Escalate to the nurse' : 'Record decision'}
          </Button>
        </div>
      </form>
    </Panel>
  );
}

function DecisionSummary({ decisionId }) {
  const { school } = useSchool();
  const decision = useDecision(school.id, decisionId);
  return (
    <Panel title="Recorded decision">
      <QueryState query={decision} loading={<TableSkeleton rows={2} label="Loading decision" />}>
        {(d) => (
          <div className="flex flex-col gap-2">
            <DecisionChip decision={d.decision} long />
            <p className="text-body-sm text-text-muted">
              Reference <span className="font-mono">{d.reference}</span> ·{' '}
              {formatDateTime(d.decidedAt, school.timezone)}
            </p>
            {d.notes ? <p className="whitespace-pre-wrap">{d.notes}</p> : null}
            {d.escalation.status !== 'none' ? (
              <InlineAlert
                tone={d.escalation.status === 'resolved' ? 'success' : 'warning'}
                title={`Nurse escalation: ${humanize(d.escalation.status)}`}
              >
                {d.escalation.resolutionNotes || 'The nurse has been notified.'}
              </InlineAlert>
            ) : null}
          </div>
        )}
      </QueryState>
    </Panel>
  );
}
