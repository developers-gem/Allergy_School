import { useState } from 'react';
import {
  ALLERGY_CATEGORIES,
  ALLERGY_SOURCES,
  COMMON_ALLERGENS,
  RECORDED_SEVERITY_LEVELS,
} from '@allergy-school/shared';
import { humanize } from '../../lib/format.js';
import { FormField, Select, TextArea, TextInput } from '../../components/ui/index.js';

export const emptyAllergy = () => ({
  allergenLabel: '',
  category: 'food',
  recordedSeverity: { asRecorded: '', level: 'unspecified' },
  documentedSymptoms: '',
  avoidanceInstructions: '',
  exposureNotes: '',
  source: 'school_nurse',
});

/** Pick only the fields a form edits from a record or proposal. */
export function allergyValues(r, { withSource = true } = {}) {
  const base = emptyAllergy();
  const v = {
    allergenLabel: r?.allergenLabel ?? base.allergenLabel,
    category: r?.category ?? base.category,
    recordedSeverity: {
      asRecorded: r?.recordedSeverity?.asRecorded ?? '',
      level: r?.recordedSeverity?.level ?? 'unspecified',
    },
    documentedSymptoms: r?.documentedSymptoms ?? '',
    avoidanceInstructions: r?.avoidanceInstructions ?? '',
    exposureNotes: r?.exposureNotes ?? '',
  };
  return withSource ? { ...v, source: r?.source ?? base.source } : v;
}

/**
 * Shared allergy fields for staff records, family proposals and nurse corrections.
 * Severity is chosen by a person to match the source document; nothing is inferred.
 * @param {{ value: any, onChange: (v: any) => void, errors?: Record<string, string>, showSource?: boolean, family?: boolean }} props
 */
export function AllergyFields({ value, onChange, errors = {}, showSource = true, family = false }) {
  const set = (patch) => onChange({ ...value, ...patch });
  // nosemgrep: node_insecure_random_generator -- a DOM id for a datalist, not a secret
  const [listId] = useState(() => `allergens-${Math.random().toString(36).slice(2)}`);
  return (
    <div className="flex flex-col gap-4">
      <FormField
        label="Allergen"
        required
        error={errors.allergenLabel}
        hint="Choose a suggestion or type another name."
      >
        <TextInput
          list={listId}
          value={value.allergenLabel}
          maxLength={80}
          onChange={(e) => set({ allergenLabel: e.target.value })}
        />
      </FormField>
      <datalist id={listId}>
        {COMMON_ALLERGENS.map((a) => (
          <option key={a} value={a} />
        ))}
      </datalist>
      <FormField label="Category" error={errors.category}>
        <Select value={value.category} onChange={(e) => set({ category: e.target.value })}>
          {ALLERGY_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {humanize(c)}
            </option>
          ))}
        </Select>
      </FormField>
      <fieldset className="flex flex-col gap-3 rounded-md border border-border p-3">
        <legend className="px-1 text-label font-medium">
          Severity {family ? 'as written by your child’s doctor' : 'as written on the source document'}
        </legend>
        <p className="text-body-sm text-text-muted">
          Copy what the {family ? 'doctor’s form' : 'source'} says. Leave “Not stated” if it gives no
          severity. The app never decides severity.
        </p>
        <FormField label="Level stated" error={errors['recordedSeverity.level']}>
          <Select
            value={value.recordedSeverity.level}
            onChange={(e) => set({ recordedSeverity: { ...value.recordedSeverity, level: e.target.value } })}
          >
            {RECORDED_SEVERITY_LEVELS.map((l) => (
              <option key={l} value={l}>
                {l === 'unspecified' ? 'Not stated' : humanize(l)}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Exact wording (optional)" error={errors['recordedSeverity.asRecorded']}>
          <TextInput
            value={value.recordedSeverity.asRecorded}
            maxLength={200}
            onChange={(e) =>
              set({ recordedSeverity: { ...value.recordedSeverity, asRecorded: e.target.value } })
            }
          />
        </FormField>
      </fieldset>
      <FormField label="Documented symptoms" error={errors.documentedSymptoms}>
        <TextArea
          value={value.documentedSymptoms}
          maxLength={2000}
          onChange={(e) => set({ documentedSymptoms: e.target.value })}
        />
      </FormField>
      <FormField label="How to avoid exposure" error={errors.avoidanceInstructions}>
        <TextArea
          value={value.avoidanceInstructions}
          maxLength={2000}
          onChange={(e) => set({ avoidanceInstructions: e.target.value })}
        />
      </FormField>
      {!family || 'exposureNotes' in value ? (
        <FormField
          label={family ? 'Anything else the nurse should know' : 'Exposure notes (nurse only)'}
          error={errors.exposureNotes}
        >
          <TextArea
            value={value.exposureNotes}
            maxLength={2000}
            onChange={(e) => set({ exposureNotes: e.target.value })}
          />
        </FormField>
      ) : null}
      {showSource ? (
        <FormField label="Source" error={errors.source}>
          <Select value={value.source} onChange={(e) => set({ source: e.target.value })}>
            {ALLERGY_SOURCES.map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </Select>
        </FormField>
      ) : null}
    </div>
  );
}
