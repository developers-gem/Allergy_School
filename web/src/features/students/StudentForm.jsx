import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { ENROLLMENT_STATUSES, GRADES, studentInputSchema, studentPatchSchema } from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { gradeLabel, humanize } from '../../lib/format.js';
import { validate } from '../../lib/forms.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Button,
  Checkbox,
  Drawer,
  FormField,
  IconButton,
  InlineAlert,
  Select,
  TextArea,
  TextInput,
} from '../../components/ui/index.js';
import { useStructure } from '../people/hooks.js';

const blank = {
  studentNumber: '',
  firstName: '',
  lastName: '',
  preferredName: '',
  dateOfBirth: '',
  grade: '',
  classroomId: '',
  groupIds: [],
  enrollmentStatus: 'enrolled',
  emergencyContacts: [],
  notes: '',
};

const fromStudent = (s) => ({
  ...blank,
  ...s,
  preferredName: s.preferredName ?? '',
  dateOfBirth: s.dateOfBirth ?? '',
  grade: s.grade ?? '',
  classroomId: s.classroomId ?? '',
  notes: s.notes ?? '',
  emergencyContacts: (s.emergencyContacts ?? []).map((c) => ({ ...c })),
});

/** Body sent to the API: empty optional values become null / are omitted. */
function toBody(f, canSeeNotes) {
  return {
    studentNumber: f.studentNumber,
    firstName: f.firstName,
    lastName: f.lastName,
    preferredName: f.preferredName,
    dateOfBirth: f.dateOfBirth || null,
    grade: f.grade || null,
    classroomId: f.classroomId || null,
    groupIds: f.groupIds,
    enrollmentStatus: f.enrollmentStatus,
    emergencyContacts: f.emergencyContacts.map((c, i) => ({
      name: c.name,
      relationship: c.relationship ?? '',
      phone: c.phone,
      priority: i + 1,
    })),
    ...(canSeeNotes ? { notes: f.notes } : {}),
  };
}

/**
 * Create or edit a student in a drawer. Validates with the same shared schema as the API.
 * @param {{ student?: any, onClose: () => void, onSaved: (s: any) => any }} props
 */
export function StudentFormDrawer({ student, onClose, onSaved }) {
  const { school } = useSchool();
  const classrooms = useStructure(school.id, 'classrooms');
  const groups = useStructure(school.id, 'groups');
  const [form, setForm] = useState(() => (student ? fromStudent(student) : blank));
  const [errors, setErrors] = useState(/** @type {Record<string, string>} */ ({}));
  const [busy, setBusy] = useState(false);
  const editing = Boolean(student);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const setContact = (i, k, v) =>
    setForm((f) => ({
      ...f,
      emergencyContacts: f.emergencyContacts.map((c, j) => (j === i ? { ...c, [k]: v } : c)),
    }));

  const save = async (e) => {
    e.preventDefault();
    const body = toBody(form, true);
    const v = validate(editing ? studentPatchSchema : studentInputSchema, body);
    if (!v.ok) {
      setErrors(v.errors);
      return;
    }
    setBusy(true);
    setErrors({});
    try {
      const saved = editing
        ? await api(`/schools/${school.id}/students/${student.id}`, { method: 'PATCH', body })
        : await api(`/schools/${school.id}/students`, { method: 'POST', body });
      await onSaved(saved);
    } catch (err) {
      const fe = err.fieldErrors ?? {};
      setErrors({
        ...fe,
        _form: err.code === 'STUDENT_NUMBER_TAKEN' ? '' : err.message,
        ...(err.code === 'STUDENT_NUMBER_TAKEN' ? { studentNumber: err.message } : {}),
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Drawer
      open
      onOpenChange={(o) => !o && onClose()}
      width="lg"
      title={editing ? 'Edit student' : 'Add a student'}
      description="Allergy records and emergency plans are added from the student's workspace."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="student-form" loading={busy}>
            {editing ? 'Save changes' : 'Add student'}
          </Button>
        </>
      }
    >
      <form id="student-form" onSubmit={save} className="flex flex-col gap-6" noValidate>
        {errors._form ? <InlineAlert tone="danger">{errors._form}</InlineAlert> : null}
        {Object.keys(errors).some((k) => k !== '_form') ? (
          <InlineAlert tone="danger" title="Check the highlighted fields" />
        ) : null}
        <div className="grid gap-4 md:grid-cols-2">
          <FormField label="First name" required error={errors.firstName}>
            <TextInput value={form.firstName} onChange={set('firstName')} />
          </FormField>
          <FormField label="Last name" required error={errors.lastName}>
            <TextInput value={form.lastName} onChange={set('lastName')} />
          </FormField>
          <FormField label="Preferred name" error={errors.preferredName}>
            <TextInput value={form.preferredName} onChange={set('preferredName')} />
          </FormField>
          <FormField
            label="Student number"
            required
            hint="Unique within the school"
            error={errors.studentNumber}
          >
            <TextInput className="font-mono" value={form.studentNumber} onChange={set('studentNumber')} />
          </FormField>
          <FormField label="Date of birth" error={errors.dateOfBirth}>
            <TextInput type="date" value={form.dateOfBirth} onChange={set('dateOfBirth')} />
          </FormField>
          <FormField label="Enrollment" error={errors.enrollmentStatus}>
            <Select value={form.enrollmentStatus} onChange={set('enrollmentStatus')}>
              {ENROLLMENT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {humanize(s)}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label="Grade" error={errors.grade}>
            <Select value={form.grade} onChange={set('grade')}>
              <option value="">Not set</option>
              {GRADES.map((g) => (
                <option key={g} value={g}>
                  {gradeLabel(g)}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label="Classroom" error={errors.classroomId}>
            <Select value={form.classroomId} onChange={set('classroomId')}>
              <option value="">None</option>
              {(classrooms.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </FormField>
        </div>
        {(groups.data ?? []).length ? (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-label font-medium">Groups</legend>
            {groups.data.map((g) => (
              <Checkbox
                key={g.id}
                label={g.name}
                checked={form.groupIds.includes(g.id)}
                onCheckedChange={(on) =>
                  setForm((f) => ({
                    ...f,
                    groupIds: on ? [...f.groupIds, g.id] : f.groupIds.filter((x) => x !== g.id),
                  }))
                }
              />
            ))}
          </fieldset>
        ) : null}
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-1 text-h3 font-semibold">Emergency contacts</legend>
          <p className="text-body-sm text-text-muted">Listed in the order to call. Up to 6.</p>
          {form.emergencyContacts.map((c, i) => (
            <div
              key={i}
              className="grid items-end gap-3 rounded-lg border border-border p-3 md:grid-cols-[1fr_1fr_1fr_auto]"
            >
              <FormField
                label={`Contact ${i + 1} name`}
                required
                error={errors[`emergencyContacts.${i}.name`]}
              >
                <TextInput value={c.name} onChange={(e) => setContact(i, 'name', e.target.value)} />
              </FormField>
              <FormField label="Relationship">
                <TextInput
                  value={c.relationship ?? ''}
                  onChange={(e) => setContact(i, 'relationship', e.target.value)}
                />
              </FormField>
              <FormField label="Phone" required error={errors[`emergencyContacts.${i}.phone`]}>
                <TextInput
                  type="tel"
                  value={c.phone}
                  onChange={(e) => setContact(i, 'phone', e.target.value)}
                />
              </FormField>
              <IconButton
                label={`Remove contact ${i + 1}`}
                icon={Trash2}
                onClick={() =>
                  setForm((f) => ({ ...f, emergencyContacts: f.emergencyContacts.filter((_, j) => j !== i) }))
                }
              />
            </div>
          ))}
          {form.emergencyContacts.length < 6 ? (
            <Button
              variant="secondary"
              size="sm"
              icon={Plus}
              className="self-start"
              onClick={() =>
                setForm((f) => ({
                  ...f,
                  emergencyContacts: [...f.emergencyContacts, { name: '', relationship: '', phone: '' }],
                }))
              }
            >
              Add contact
            </Button>
          ) : null}
        </fieldset>
        <FormField
          label="Internal notes"
          hint="Visible only to staff who maintain student records. Do not record allergy or medical details here."
          error={errors.notes}
        >
          <TextArea maxLength={4000} value={form.notes} onChange={set('notes')} />
        </FormField>
      </form>
    </Drawer>
  );
}
