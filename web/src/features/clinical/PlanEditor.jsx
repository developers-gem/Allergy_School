import { useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { PLAN_SECTION_KEYS, planDraftInputSchema } from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { serverFieldErrors, validate } from '../../lib/forms.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Button,
  FormField,
  IconButton,
  InlineAlert,
  Select,
  TextArea,
  TextInput,
} from '../../components/ui/index.js';
import { FileList, FileUploader } from './FileUploader.jsx';

export const SECTION_TITLES = {
  warning_signs: 'Warning signs',
  response_steps: 'What to do',
  medication: 'Medication',
  medication_location: 'Where medication is kept',
  contacts: 'Who to contact',
  other: 'Other instructions',
};

const MED_FIELDS = [
  { field: 'name', label: 'Medication', max: 120, req: true },
  { field: 'dose', label: 'Dose as prescribed', max: 120, req: false },
  { field: 'route', label: 'Route', max: 60, req: false },
  { field: 'location', label: 'Where it is kept', max: 200, req: false },
];
const PHYSICIAN_FIELDS = [
  { field: 'name', label: 'Physician name', max: 120 },
  { field: 'organization', label: 'Practice', max: 160 },
  { field: 'phone', label: 'Physician phone', max: 32 },
];

const blankDraft = () => ({
  content: {
    sections: [
      { key: 'warning_signs', title: SECTION_TITLES.warning_signs, paragraphs: [{ text: '' }] },
      { key: 'response_steps', title: SECTION_TITLES.response_steps, paragraphs: [{ text: '' }] },
    ],
  },
  structured: { medications: [], physician: { name: '', phone: '', organization: '' } },
  changeSummary: '',
  sourceDocumentIds: [],
});

/** Editable copy of a version. Paragraph ids (pid) are kept so later versions can be compared. */
export function draftFrom(v) {
  if (!v) return blankDraft();
  return {
    content: {
      sections: v.content.sections.map((s) => ({
        key: s.key,
        title: s.title,
        paragraphs: s.paragraphs.map((p) => ({ pid: p.pid, text: p.text })),
      })),
    },
    structured: {
      medications: (v.structured?.medications ?? []).map((m) => ({ ...m })),
      physician: { name: '', phone: '', organization: '', ...(v.structured?.physician ?? {}) },
    },
    changeSummary: v.status === 'draft' ? (v.changeSummary ?? '') : '',
    sourceDocumentIds: v.status === 'draft' ? [...(v.sourceDocumentIds ?? [])] : [],
  };
}

/**
 * Create or edit a plan draft. Text is entered by school staff from the signed source plan; nothing
 * is generated.
 * @param {{ student: any, version?: any, basis?: any, onSaved: (v: any) => void, onCancel: () => void }} props
 */
export function PlanEditor({ student, version, basis, onSaved, onCancel }) {
  const { school } = useSchool();
  const [d, setD] = useState(() => draftFrom(version ?? basis));
  const [errors, setErrors] = useState(/** @type {Record<string,string>} */ ({}));
  const [error, setError] = useState(/** @type {any} */ (null));
  const [busy, setBusy] = useState(false);
  const sections = d.content.sections;
  const setSections = (next) => setD({ ...d, content: { sections: next } });
  const setSection = (i, patch) => setSections(sections.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const move = (arr, i, by) => {
    const next = [...arr];
    const [x] = next.splice(i, 1);
    next.splice(i + by, 0, x);
    return next;
  };
  const meds = d.structured.medications;
  const setMeds = (next) => setD({ ...d, structured: { ...d.structured, medications: next } });
  const unusedKeys = PLAN_SECTION_KEYS.filter((k) => !sections.some((s) => s.key === k));

  const save = async (e) => {
    e.preventDefault();
    const v = validate(planDraftInputSchema, d);
    setErrors(v.errors ?? {});
    if (!v.ok) {
      setError({ message: 'Some fields need attention.' });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const base = `/schools/${school.id}/students/${student.id}/plan/versions`;
      const saved = version
        ? await api(`${base}/${version.id}`, { method: 'PATCH', body: v.data })
        : await api(base, { method: 'POST', body: v.data });
      await onSaved(saved);
    } catch (err) {
      setErrors(serverFieldErrors(err));
      setError(err);
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} className="flex flex-col gap-6" noValidate aria-label="Plan draft">
      {error ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
      <p className="text-body-sm text-text-muted">
        Copy the instructions exactly as written on the signed plan. Keep one instruction per paragraph so
        changes in later versions are easy to see.
      </p>
      {errors['content.sections'] ? (
        <InlineAlert tone="danger">{errors['content.sections']}</InlineAlert>
      ) : null}
      {sections.map((s, i) => (
        <fieldset key={`${s.key}-${i}`} className="flex flex-col gap-3 rounded-lg border border-border p-4">
          <legend className="px-1 font-semibold">{s.title || SECTION_TITLES[s.key]}</legend>
          <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
            <FormField label="Section type">
              <Select
                value={s.key}
                onChange={(e) =>
                  setSection(i, {
                    key: e.target.value,
                    title: s.title === SECTION_TITLES[s.key] ? SECTION_TITLES[e.target.value] : s.title,
                  })
                }
              >
                {[s.key, ...unusedKeys].map((k) => (
                  <option key={k} value={k}>
                    {SECTION_TITLES[k]}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField label="Heading" required error={errors[`content.sections.${i}.title`]}>
              <TextInput
                value={s.title}
                maxLength={120}
                onChange={(e) => setSection(i, { title: e.target.value })}
              />
            </FormField>
            <div className="flex items-end gap-1">
              <IconButton
                label={`Move ${s.title} up`}
                icon={ArrowUp}
                disabled={i === 0}
                onClick={() => setSections(move(sections, i, -1))}
              />
              <IconButton
                label={`Move ${s.title} down`}
                icon={ArrowDown}
                disabled={i === sections.length - 1}
                onClick={() => setSections(move(sections, i, 1))}
              />
              <IconButton
                label={`Remove section ${s.title}`}
                icon={Trash2}
                disabled={sections.length === 1}
                onClick={() => setSections(sections.filter((_, j) => j !== i))}
              />
            </div>
          </div>
          {s.paragraphs.map((p, k) => (
            <div key={p.pid ?? `new-${k}`} className="flex items-start gap-2">
              <FormField
                className="flex-1"
                label={`${s.title || 'Section'}: paragraph ${k + 1}`}
                required
                error={errors[`content.sections.${i}.paragraphs.${k}.text`]}
              >
                <TextArea
                  value={p.text}
                  maxLength={2000}
                  onChange={(e) =>
                    setSection(i, {
                      paragraphs: s.paragraphs.map((x, j) => (j === k ? { ...x, text: e.target.value } : x)),
                    })
                  }
                />
              </FormField>
              <IconButton
                className="mt-7"
                label={`Remove paragraph ${k + 1} from ${s.title}`}
                icon={Trash2}
                disabled={s.paragraphs.length === 1}
                onClick={() => setSection(i, { paragraphs: s.paragraphs.filter((_, j) => j !== k) })}
              />
            </div>
          ))}
          <Button
            type="button"
            variant="tertiary"
            size="sm"
            icon={Plus}
            className="self-start"
            onClick={() => setSection(i, { paragraphs: [...s.paragraphs, { text: '' }] })}
          >
            Add paragraph <span className="sr-only">to {s.title}</span>
          </Button>
        </fieldset>
      ))}
      {unusedKeys.length ? (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          icon={Plus}
          className="self-start"
          onClick={() =>
            setSections([
              ...sections,
              { key: unusedKeys[0], title: SECTION_TITLES[unusedKeys[0]], paragraphs: [{ text: '' }] },
            ])
          }
        >
          Add section
        </Button>
      ) : null}

      <fieldset className="flex flex-col gap-3 rounded-lg border border-border p-4">
        <legend className="px-1 font-semibold">Medication on the plan</legend>
        {meds.length === 0 ? <p className="text-body-sm text-text-muted">None listed.</p> : null}
        {meds.map((m, i) => (
          <div key={i} className="grid gap-3 sm:grid-cols-[2fr_1fr_1fr_2fr_auto]">
            {MED_FIELDS.map(({ field, label, max, req }) => (
              <FormField
                key={field}
                label={`${label} (${i + 1})`}
                required={req}
                error={errors[`structured.medications.${i}.${field}`]}
              >
                <TextInput
                  value={m[field] ?? ''}
                  maxLength={max}
                  onChange={(e) =>
                    setMeds(meds.map((x, j) => (j === i ? { ...x, [field]: e.target.value } : x)))
                  }
                />
              </FormField>
            ))}
            <div className="flex items-end">
              <IconButton
                label={`Remove medication ${i + 1}`}
                icon={Trash2}
                onClick={() => setMeds(meds.filter((_, j) => j !== i))}
              />
            </div>
          </div>
        ))}
        <Button
          type="button"
          variant="tertiary"
          size="sm"
          icon={Plus}
          className="self-start"
          disabled={meds.length >= 10}
          onClick={() => setMeds([...meds, { name: '', dose: '', route: '', location: '' }])}
        >
          Add medication
        </Button>
        <div className="grid gap-3 sm:grid-cols-3">
          {PHYSICIAN_FIELDS.map(({ field, label, max }) => (
            <FormField key={field} label={label}>
              <TextInput
                value={d.structured.physician[field]}
                maxLength={max}
                onChange={(e) =>
                  setD({
                    ...d,
                    structured: {
                      ...d.structured,
                      physician: { ...d.structured.physician, [field]: e.target.value },
                    },
                  })
                }
              />
            </FormField>
          ))}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-3">
        <legend className="font-semibold">Signed source plan</legend>
        <FileList
          schoolId={school.id}
          files={d.sourceDocumentIds.map((id) => ({ id, filename: 'Source document' }))}
          onRemove={(f) => setD({ ...d, sourceDocumentIds: d.sourceDocumentIds.filter((x) => x !== f.id) })}
        />
        <FileUploader
          schoolId={school.id}
          studentId={student.id}
          purpose="plan_document"
          label="Upload the signed plan"
          onUploaded={(f) => setD((cur) => ({ ...cur, sourceDocumentIds: [...cur.sourceDocumentIds, f.id] }))}
        />
      </fieldset>

      <FormField label="What changed in this version" error={errors.changeSummary}>
        <TextArea
          value={d.changeSummary}
          maxLength={500}
          onChange={(e) => setD({ ...d, changeSummary: e.target.value })}
        />
      </FormField>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" loading={busy}>
          {version ? 'Save draft' : 'Create draft'}
        </Button>
        <Button type="button" variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
