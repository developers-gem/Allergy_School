import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Sparkles } from 'lucide-react';
import { translationOverrideSchema } from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { formatDateTime } from '../../lib/format.js';
import { validate } from '../../lib/forms.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Breadcrumbs,
  Button,
  ConfirmDialog,
  ErrorState,
  FormField,
  InlineAlert,
  PageHeader,
  Panel,
  Skeleton,
  Tag,
  TextArea,
  cx,
  useToast,
} from '../../components/ui/index.js';
import { FLAG_LABEL, TRANSLATION_STATUS } from './labels.js';

const AI_MESSAGES = {
  disabled: 'AI help is turned off, so every paragraph starts empty. Write each translation.',
  failed: 'The AI service did not respond, so every paragraph starts empty. Write each translation.',
  refused: 'The AI service declined, so every paragraph starts empty. Write each translation.',
  rejected_validation: 'The AI output did not pass our checks and was discarded. Write each translation.',
};

/**
 * Review a plan translation paragraph by paragraph. Fidelity checks compare numbers, medication
 * names, contact details and dates with the original; approval stays blocked until every paragraph
 * has text and each flag is fixed or accepted with a reason.
 */
export function TranslationReviewPage() {
  const { translationId = '' } = useParams();
  const { school, base, can } = useSchool();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const key = ['translations', school.id, 'one', translationId];
  const q = useQuery({
    queryKey: key,
    queryFn: () => api(`/schools/${school.id}/plan-translations/${translationId}`),
  });
  const [error, setError] = useState(/** @type {any} */ (null));
  const [busy, setBusy] = useState(/** @type {string|null} */ (null));
  const [confirm, setConfirm] = useState(/** @type {null|'approve'|'release'|'discard'} */ (null));

  if (q.isPending) return <Skeleton className="h-96" />;
  if (q.isError)
    return (
      <ErrorState
        title={
          /** @type {any} */ (q.error).status === 404 ? 'Translation not found' : 'This could not be loaded'
        }
        error={q.error}
      />
    );
  const t = q.data;
  const draft = t.status === 'draft';
  const tp = `/schools/${school.id}/plan-translations/${translationId}`;
  const update = (next) => {
    qc.setQueryData(key, next);
    qc.invalidateQueries({ queryKey: ['translations', school.id, t.studentId] });
  };
  const act = async (action) => {
    setBusy(action);
    setError(null);
    try {
      if (action === 'discard') {
        await api(tp, { method: 'DELETE' });
        await qc.invalidateQueries({ queryKey: ['translations', school.id] });
        toast('Draft discarded');
        navigate(`${base}/students/${t.studentId}/translations`);
        return;
      }
      update(await api(`${tp}/${action}`, { method: 'POST' }));
      toast(action === 'approve' ? 'Translation approved' : 'Released to the family');
      setConfirm(null);
    } catch (e) {
      setError(e);
      setConfirm(null);
    } finally {
      setBusy(null);
    }
  };
  const st = TRANSLATION_STATUS[t.status];
  const sections = [];
  for (const p of t.paragraphs) {
    let s = sections.find((x) => x.key === p.sectionKey);
    if (!s) sections.push((s = { key: p.sectionKey, items: [] }));
    s.items.push(p);
  }

  return (
    <>
      <PageHeader
        breadcrumbs={
          <Breadcrumbs
            items={[
              { label: 'Student', to: `${base}/students/${t.studentId}/translations` },
              { label: `${t.languageName} translation` },
            ]}
          />
        }
        title={`${t.languageName} translation of the emergency plan`}
        description={`Started ${formatDateTime(t.createdAt, school.timezone)} · ${t.paragraphCount} paragraphs`}
        actions={<Tag tone={/** @type {any} */ (st.tone)}>{st.label}</Tag>}
      />
      {!t.current && t.status !== 'superseded' ? (
        <InlineAlert tone="warning" title="The plan changed">
          A newer plan was approved after this translation started. It cannot be approved or released; start a
          new translation.
        </InlineAlert>
      ) : null}
      {t.aiRun && t.aiRun.status !== 'succeeded' ? (
        <InlineAlert tone="info" title="No AI suggestion">
          {AI_MESSAGES[t.aiRun.status] ?? AI_MESSAGES.failed}
        </InlineAlert>
      ) : null}
      {t.aiRun?.status === 'succeeded' ? (
        <p className="flex items-center gap-2 text-body-sm text-text-muted">
          <Sparkles aria-hidden="true" className="size-4 text-amber-700" />
          Suggestions by {t.aiRun.provider}
          {t.aiRun.model ? ` (${t.aiRun.model})` : ''}, prompt {t.aiRun.promptVersion}. A bilingual reviewer
          must check medical meaning, conditions, doses and contacts.
        </p>
      ) : null}
      {t.aiReviewNotes.length ? (
        <Panel title="Notes from the AI suggestion">
          <ul className="list-disc pl-5 text-body-sm">
            {t.aiReviewNotes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </Panel>
      ) : null}
      {error ? (
        <InlineAlert
          tone="danger"
          title={error.code === 'TRANSLATION_BLOCKED' ? 'Not ready to approve' : undefined}
        >
          {error.message}
        </InlineAlert>
      ) : null}

      <Panel>
        <div className="flex flex-wrap items-center gap-3">
          {draft ? (
            t.blockers.length ? (
              <p className="flex flex-1 items-center gap-2 font-medium text-amber-700">
                <AlertTriangle aria-hidden="true" className="size-5" />
                {t.blockers.length} paragraph{t.blockers.length > 1 ? 's need' : ' needs'} attention before
                approval
              </p>
            ) : (
              <p className="flex flex-1 items-center gap-2 font-medium text-teal-700">
                <CheckCircle2 aria-hidden="true" className="size-5" />
                Every paragraph is ready
              </p>
            )
          ) : (
            <p className="flex-1 text-body-sm text-text-muted">
              {t.status === 'approved' ? 'Approved. Families see it only after release.' : null}
              {t.status === 'released' ? `Released ${formatDateTime(t.releasedAt, school.timezone)}.` : null}
              {t.status === 'superseded' ? 'Replaced by a newer translation.' : null}
            </p>
          )}
          {draft && can('translation.approve') ? (
            <Button disabled={Boolean(busy) || !t.current} onClick={() => setConfirm('approve')}>
              Approve translation
            </Button>
          ) : null}
          {t.status === 'approved' && can('translation.approve') ? (
            <Button disabled={Boolean(busy) || !t.current} onClick={() => setConfirm('release')}>
              Release to family
            </Button>
          ) : null}
          {draft ? (
            <Button variant="tertiary" disabled={Boolean(busy)} onClick={() => setConfirm('discard')}>
              Discard draft
            </Button>
          ) : null}
        </div>
      </Panel>

      {sections.map((s) => (
        <section
          key={s.key}
          className="flex flex-col gap-3"
          aria-label={`Section: ${s.items[0]?.sourceText ?? s.key}`}
        >
          {s.items.map((p) => (
            <ParagraphRow key={p.pid} t={t} p={p} draft={draft} onSaved={update} />
          ))}
        </section>
      ))}

      <ConfirmDialog
        open={confirm === 'approve'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Approve this translation?"
        confirmLabel="Approve"
        loading={busy === 'approve'}
        onConfirm={() => act('approve')}
      >
        You confirm that a qualified reviewer checked every paragraph against the English plan. The text is
        locked once approved.
      </ConfirmDialog>
      <ConfirmDialog
        open={confirm === 'release'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Release to the family?"
        confirmLabel="Release"
        loading={busy === 'release'}
        onConfirm={() => act('release')}
      >
        The child’s families will see this translation next to the English plan, which stays the official
        record. It replaces any earlier {t.languageName} translation.
      </ConfirmDialog>
      <ConfirmDialog
        open={confirm === 'discard'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Discard this draft?"
        confirmLabel="Discard"
        tone="danger"
        loading={busy === 'discard'}
        onConfirm={() => act('discard')}
      >
        The draft and its edits are deleted. Nothing was released from it.
      </ConfirmDialog>
    </>
  );
}

function ParagraphRow({ t, p, draft, onSaved }) {
  const { school, can } = useSchool();
  const toast = useToast();
  const [text, setText] = useState(p.finalText);
  const [reason, setReason] = useState('');
  const [overriding, setOverriding] = useState(false);
  const [error, setError] = useState(/** @type {any} */ (null));
  const [reasonError, setReasonError] = useState('');
  const [busy, setBusy] = useState(false);
  const tp = `/schools/${school.id}/plan-translations/${t.id}/paragraphs/${encodeURIComponent(p.pid)}`;
  const dirty = text !== p.finalText;
  const blocked = !p.finalText.trim() || (p.flags.length > 0 && !p.override);
  const label = p.kind === 'title' ? 'Section heading' : 'Paragraph';

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const next = await api(tp, { method: 'PUT', body: { finalText: text } });
      onSaved(next);
      const saved = next.paragraphs.find((x) => x.pid === p.pid);
      toast(saved?.flags.length ? 'Saved, with fidelity flags to resolve' : 'Paragraph saved');
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const override = async () => {
    const v = validate(translationOverrideSchema, { reason });
    setReasonError(v.errors?.reason ?? '');
    if (!v.ok) return;
    setBusy(true);
    setError(null);
    try {
      onSaved(await api(`${tp}/override`, { method: 'POST', body: v.data }));
      setOverriding(false);
      toast('Flag accepted with your reason');
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <article
      aria-label={`${label}: ${p.sourceText.slice(0, 80)}`}
      className={cx(
        'grid gap-4 rounded-lg border bg-surface p-4 lg:grid-cols-2',
        draft && blocked ? 'border-amber-700' : 'border-border',
      )}
    >
      <div className="flex flex-col gap-2">
        <h3 className="text-label font-semibold text-text-muted uppercase">{label}: original (English)</h3>
        <p className={cx('whitespace-pre-wrap', p.kind === 'title' && 'font-semibold')}>{p.sourceText}</p>
        {p.aiText && p.aiText !== p.finalText ? (
          <div className="rounded-md border border-dashed border-amber-700 bg-amber-50 p-2 text-body-sm">
            <p className="font-medium">AI suggestion (not reviewed)</p>
            <p className="whitespace-pre-wrap" lang={t.language} dir={t.direction}>
              {p.aiText}
            </p>
          </div>
        ) : null}
      </div>
      <div className="flex flex-col gap-2">
        {draft ? (
          <FormField
            label={`${label} in ${t.languageName}`}
            hint={
              p.aiText && p.aiText === p.finalText ? 'Starts from the AI suggestion. Check it.' : undefined
            }
          >
            <TextArea
              rows={p.kind === 'title' ? 1 : 3}
              value={text}
              lang={t.language}
              dir={t.direction}
              maxLength={4000}
              onChange={(e) => setText(e.target.value)}
            />
          </FormField>
        ) : (
          <>
            <h3 className="text-label font-semibold text-text-muted uppercase">{t.languageName}</h3>
            <p className="whitespace-pre-wrap" lang={t.language} dir={t.direction}>
              {p.finalText}
            </p>
          </>
        )}
        {p.flags.length ? (
          <ul className="flex flex-col gap-1" aria-label="Fidelity flags">
            {p.flags.map((f) => (
              <li
                key={f}
                className={cx(
                  'flex items-center gap-2 text-body-sm font-medium',
                  p.override ? 'text-text-muted' : 'text-red-700',
                )}
              >
                <AlertTriangle aria-hidden="true" className="size-4" />
                {FLAG_LABEL[f] ?? f}
                {p.override ? ' (accepted)' : ''}
              </li>
            ))}
          </ul>
        ) : p.finalText.trim() ? (
          <p className="flex items-center gap-2 text-body-sm text-teal-700">
            <CheckCircle2 aria-hidden="true" className="size-4" />
            Fidelity checks passed
          </p>
        ) : (
          <p className="text-body-sm font-medium text-amber-700">No translation yet</p>
        )}
        {p.override ? (
          <p className="text-body-sm text-text-muted">
            Accepted by a reviewer {formatDateTime(p.override.at, school.timezone)}: {p.override.reason}
          </p>
        ) : null}
        {error ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
        {draft ? (
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="secondary"
              loading={busy && !overriding}
              disabled={!dirty || !text.trim() || busy}
              onClick={save}
            >
              Save <span className="sr-only">{label.toLowerCase()}</span>
            </Button>
            {p.flags.length && !p.override && !dirty && can('translation.approve') ? (
              <Button size="sm" variant="tertiary" onClick={() => setOverriding((o) => !o)}>
                Accept as written…
              </Button>
            ) : null}
          </div>
        ) : null}
        {overriding ? (
          <div className="flex flex-col gap-2 rounded-md border border-border p-3">
            <FormField label="Why is this correct as written?" required error={reasonError}>
              <TextArea value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
            </FormField>
            <div>
              <Button size="sm" loading={busy} onClick={override}>
                Accept with reason
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </article>
  );
}
