import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { TRAINING_ASSIGNABLE_ROLES, TRAINING_CATEGORIES, courseInputSchema } from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { serverFieldErrors, validate } from '../../lib/forms.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Breadcrumbs,
  Button,
  Checkbox,
  ErrorState,
  FormField,
  IconButton,
  InlineAlert,
  PageHeader,
  Panel,
  Select,
  Skeleton,
  Tag,
  TextArea,
  TextInput,
  useToast,
} from '../../components/ui/index.js';
import { CATEGORY_LABEL, ROLE_LABEL } from './labels.jsx';

let seq = 0;
const nextId = (prefix) => `${prefix}${Date.now().toString(36).slice(-4)}${(seq++).toString(36)}`;
const blankQuestion = () => ({
  id: nextId('q'),
  prompt: '',
  options: [
    { id: nextId('o'), text: '' },
    { id: nextId('o'), text: '' },
  ],
  correctOptionIds: [],
});
const blankModule = () => ({ title: '', body: '', durationMinutes: 5, questions: [] });
const blankCourse = () => ({
  title: '',
  category: 'allergy_awareness',
  description: '',
  audienceRoles: [],
  renewalIntervalMonths: 12,
  passMark: 80,
  modules: [blankModule()],
});

/**
 * Create or edit a course. Correct answers are set here and never sent to learners. Editing the
 * content of a published course creates a new version; completions keep the version they passed.
 */
export function CourseEditorPage() {
  const { courseId } = useParams();
  const { school, base } = useSchool();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const existing = useQuery({
    queryKey: ['training', school.id, 'course-manage', courseId],
    queryFn: () => api(`/schools/${school.id}/training/courses/${courseId}/manage`),
    enabled: Boolean(courseId),
  });
  const [course, setCourse] = useState(/** @type {any} */ (courseId ? null : blankCourse()));
  const [errors, setErrors] = useState(/** @type {Record<string,string>} */ ({}));
  const [error, setError] = useState(/** @type {any} */ (null));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (existing.data && !course) {
      const { title, category, description, audienceRoles, renewalIntervalMonths, passMark, modules } =
        existing.data;
      setCourse({
        title,
        category,
        description,
        audienceRoles,
        renewalIntervalMonths,
        passMark,
        modules: modules.map(({ title: t, body, durationMinutes, questions }) => ({
          title: t,
          body,
          durationMinutes,
          questions,
        })),
      });
    }
  }, [existing.data, course]);

  const crumbs = (
    <Breadcrumbs
      items={[
        { label: 'Training admin', to: `${base}/training/manage` },
        { label: courseId ? 'Edit course' : 'New course' },
      ]}
    />
  );
  if (courseId && existing.isError)
    return <ErrorState error={existing.error} onRetry={() => existing.refetch()} />;
  if (!course) return <Skeleton className="h-96" />;
  const archived = existing.data?.status === 'archived';

  const set = (patch) => setCourse((c) => ({ ...c, ...patch }));
  const setModule = (i, patch) =>
    set({ modules: course.modules.map((m, j) => (j === i ? { ...m, ...patch } : m)) });
  const setQuestion = (mi, qi, patch) =>
    setModule(mi, {
      questions: course.modules[mi].questions.map((q, j) => (j === qi ? { ...q, ...patch } : q)),
    });

  const save = async () => {
    const v = validate(courseInputSchema, course);
    setErrors(v.errors ?? {});
    if (!v.ok) {
      setError({
        message:
          'Some fields need attention. Every question needs at least two options and one correct answer.',
      });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const saved = await api(`/schools/${school.id}/training/courses${courseId ? `/${courseId}` : ''}`, {
        method: courseId ? 'PUT' : 'POST',
        body: v.data,
      });
      await qc.invalidateQueries({ queryKey: ['training', school.id] });
      toast(courseId ? `Saved (version ${saved.version})` : 'Draft course created');
      navigate(`${base}/training/manage`);
    } catch (e) {
      setErrors(serverFieldErrors(e));
      setError(e);
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        breadcrumbs={crumbs}
        title={courseId ? course.title || 'Edit course' : 'New course'}
        description={
          existing.data
            ? `Version ${existing.data.version} · ${existing.data.status === 'published' ? 'Published: saving content changes creates a new version.' : existing.data.status === 'draft' ? 'Draft' : 'Archived'}`
            : 'Courses start as drafts. Publish when ready.'
        }
      />
      {archived ? (
        <InlineAlert tone="warning">Archived courses cannot be edited. Publish it again first.</InlineAlert>
      ) : null}
      {error ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
      <Panel title="About the course">
        <div className="grid gap-4 md:grid-cols-2">
          <FormField label="Title" required error={errors.title} className="md:col-span-2">
            <TextInput
              value={course.title}
              maxLength={160}
              onChange={(e) => set({ title: e.target.value })}
            />
          </FormField>
          <FormField label="Topic">
            <Select value={course.category} onChange={(e) => set({ category: e.target.value })}>
              {TRAINING_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_LABEL[c]}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label="Pass mark (%)" required error={errors.passMark}>
            <TextInput
              type="number"
              min={1}
              max={100}
              value={course.passMark}
              onChange={(e) => set({ passMark: Number(e.target.value) })}
            />
          </FormField>
          <FormField
            label="Renew every (months)"
            error={errors.renewalIntervalMonths}
            hint="Leave empty if completion never expires."
          >
            <TextInput
              type="number"
              min={1}
              max={60}
              value={course.renewalIntervalMonths ?? ''}
              onChange={(e) =>
                set({ renewalIntervalMonths: e.target.value === '' ? null : Number(e.target.value) })
              }
            />
          </FormField>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 font-medium">Recommended for</legend>
            {TRAINING_ASSIGNABLE_ROLES.map((r) => (
              <Checkbox
                key={r}
                label={ROLE_LABEL[r]}
                checked={course.audienceRoles.includes(r)}
                onCheckedChange={(v) =>
                  set({
                    audienceRoles: v
                      ? [...course.audienceRoles, r]
                      : course.audienceRoles.filter((x) => x !== r),
                  })
                }
              />
            ))}
          </fieldset>
          <FormField label="Description" error={errors.description} className="md:col-span-2">
            <TextArea
              value={course.description}
              maxLength={2000}
              onChange={(e) => set({ description: e.target.value })}
            />
          </FormField>
        </div>
      </Panel>

      {course.modules.map((m, mi) => (
        <Panel
          key={mi}
          title={`Module ${mi + 1}`}
          actions={
            course.modules.length > 1 ? (
              <IconButton
                label={`Remove module ${mi + 1}`}
                icon={Trash2}
                onClick={() => set({ modules: course.modules.filter((_, j) => j !== mi) })}
              />
            ) : null
          }
        >
          <div className="flex flex-col gap-4">
            <div className="grid gap-4 md:grid-cols-[1fr_160px]">
              <FormField label="Module title" required error={errors[`modules.${mi}.title`]}>
                <TextInput
                  value={m.title}
                  maxLength={160}
                  onChange={(e) => setModule(mi, { title: e.target.value })}
                />
              </FormField>
              <FormField label="Minutes">
                <TextInput
                  type="number"
                  min={1}
                  max={240}
                  value={m.durationMinutes}
                  onChange={(e) => setModule(mi, { durationMinutes: Number(e.target.value) })}
                />
              </FormField>
            </div>
            <FormField label="Content" required error={errors[`modules.${mi}.body`]}>
              <TextArea
                rows={6}
                value={m.body}
                maxLength={20000}
                onChange={(e) => setModule(mi, { body: e.target.value })}
              />
            </FormField>
            {m.questions.map((q, qi) => (
              <fieldset key={q.id} className="flex flex-col gap-3 rounded-md border border-border p-4">
                <legend className="px-1 font-semibold">Question {qi + 1}</legend>
                <FormField label="Question" required error={errors[`modules.${mi}.questions.${qi}.prompt`]}>
                  <TextInput
                    value={q.prompt}
                    maxLength={500}
                    onChange={(e) => setQuestion(mi, qi, { prompt: e.target.value })}
                  />
                </FormField>
                <p className="text-body-sm text-text-muted">
                  Tick every correct answer. Learners never see which are correct.
                </p>
                {q.options.map((o, oi) => (
                  <div key={o.id} className="flex items-end gap-3">
                    <FormField label={`Option ${oi + 1}`} className="flex-1">
                      <TextInput
                        value={o.text}
                        maxLength={300}
                        onChange={(e) =>
                          setQuestion(mi, qi, {
                            options: q.options.map((x) =>
                              x.id === o.id ? { ...x, text: e.target.value } : x,
                            ),
                          })
                        }
                      />
                    </FormField>
                    <Checkbox
                      className="pb-2"
                      label={
                        <>
                          Correct
                          <span className="sr-only">
                            {' '}
                            answer: option {oi + 1} of question {qi + 1}
                          </span>
                        </>
                      }
                      checked={q.correctOptionIds.includes(o.id)}
                      onCheckedChange={(v) =>
                        setQuestion(mi, qi, {
                          correctOptionIds: v
                            ? [...q.correctOptionIds, o.id]
                            : q.correctOptionIds.filter((x) => x !== o.id),
                        })
                      }
                    />
                    {q.options.length > 2 ? (
                      <IconButton
                        label={`Remove option ${oi + 1} of question ${qi + 1}`}
                        icon={Trash2}
                        onClick={() =>
                          setQuestion(mi, qi, {
                            options: q.options.filter((x) => x.id !== o.id),
                            correctOptionIds: q.correctOptionIds.filter((x) => x !== o.id),
                          })
                        }
                      />
                    ) : null}
                  </div>
                ))}
                {errors[`modules.${mi}.questions.${qi}.correctOptionIds`] ? (
                  <p className="text-body-sm text-red-700">
                    {errors[`modules.${mi}.questions.${qi}.correctOptionIds`]}
                  </p>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  {q.options.length < 6 ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={Plus}
                      onClick={() =>
                        setQuestion(mi, qi, { options: [...q.options, { id: nextId('o'), text: '' }] })
                      }
                    >
                      Add option <span className="sr-only">to question {qi + 1}</span>
                    </Button>
                  ) : null}
                  <Button
                    size="sm"
                    variant="tertiary"
                    onClick={() => setModule(mi, { questions: m.questions.filter((_, j) => j !== qi) })}
                  >
                    Remove question {qi + 1}
                  </Button>
                </div>
              </fieldset>
            ))}
            <div>
              <Button
                size="sm"
                variant="secondary"
                icon={Plus}
                onClick={() => setModule(mi, { questions: [...m.questions, blankQuestion()] })}
              >
                Add question <span className="sr-only">to module {mi + 1}</span>
              </Button>
            </div>
          </div>
        </Panel>
      ))}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="secondary"
          icon={Plus}
          onClick={() => set({ modules: [...course.modules, blankModule()] })}
        >
          Add module
        </Button>
        <Button loading={busy} disabled={archived} onClick={save}>
          {courseId ? 'Save course' : 'Create draft'}
        </Button>
        {existing.data ? <Tag tone="neutral">Version {existing.data.version}</Tag> : null}
      </div>
    </>
  );
}
