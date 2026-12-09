import { useId, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Camera } from 'lucide-react';
import { LABEL_MAX_BYTES, LABEL_MIME_TYPES, labelCreateSchema } from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { serverFieldErrors, validate } from '../../lib/forms.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Breadcrumbs,
  Button,
  FormField,
  InlineAlert,
  PageHeader,
  Panel,
  TextArea,
  TextInput,
  cx,
} from '../../components/ui/index.js';
import { formatBytes } from '../clinical/labels.jsx';
import { uploadFile } from '../clinical/hooks.js';
import { useRefreshCafeteria } from './hooks.js';

const SOURCES = [
  { value: 'pasted', label: 'Paste the ingredient list', hint: 'From a supplier sheet or website.' },
  { value: 'photo', label: 'Photo of the label', hint: 'PNG or JPEG.' },
  { value: 'manual', label: 'Type it from the package', hint: 'AI is not used.' },
];

/** Submit a food label. When AI is available the next screen shows a draft to check. */
export function NewLabelPage({ upload = uploadFile }) {
  const { school, base } = useSchool();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const menuItemId = params.get('menuItemId') ?? undefined;
  const refresh = useRefreshCafeteria(school.id);
  const menuItem = useQuery({
    queryKey: ['cafeteria', school.id, 'menu-item', menuItemId],
    queryFn: () => api(`/schools/${school.id}/cafeteria/menu-items/${menuItemId}`),
    enabled: Boolean(menuItemId),
  });
  const [source, setSource] = useState('pasted');
  const [v, setV] = useState({ productName: '', brand: '', rawText: '' });
  const [photo, setPhoto] = useState(/** @type {any} */ (null));
  const [photoState, setPhotoState] = useState(
    /** @type {{ status: string, message?: string }} */ ({ status: 'idle' }),
  );
  const [errors, setErrors] = useState(/** @type {Record<string,string>} */ ({}));
  const [error, setError] = useState(/** @type {any} */ (null));
  const [busy, setBusy] = useState(false);
  const inputId = useId();
  const input = useRef(/** @type {HTMLInputElement|null} */ (null));
  const set = (k) => (e) => setV((p) => ({ ...p, [k]: e.target.value }));

  const onPhoto = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!LABEL_MIME_TYPES.includes(file.type) || file.size === 0 || file.size > LABEL_MAX_BYTES) {
      setPhotoState({
        status: 'error',
        message: `Choose a PNG or JPEG up to ${formatBytes(LABEL_MAX_BYTES)}.`,
      });
      return;
    }
    setPhotoState({ status: 'uploading', message: `Uploading ${file.name}…` });
    try {
      const done = await upload(school.id, { file, purpose: 'cafeteria_label', studentId: undefined });
      setPhoto(done);
      setPhotoState({ status: 'done', message: `${done.filename} uploaded.` });
    } catch (err) {
      setPhotoState({ status: 'error', message: err.message || 'The upload failed.' });
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    const body = {
      source,
      productName: v.productName,
      brand: v.brand,
      rawText: source === 'photo' ? '' : v.rawText,
      ...(source === 'photo' && photo ? { imageFileId: photo.id } : {}),
      ...(menuItemId ? { menuItemId } : {}),
    };
    const r = validate(labelCreateSchema, body);
    setErrors(r.errors ?? {});
    if (!r.ok) return;
    setBusy(true);
    setError(null);
    try {
      const created = await api(`/schools/${school.id}/cafeteria/labels`, { method: 'POST', body: r.data });
      await refresh();
      navigate(`${base}/cafeteria/reviews/${created.review.id}`);
    } catch (err) {
      setErrors(serverFieldErrors(err));
      setError(err);
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Review a label"
        description={
          menuItem.data
            ? `For ${menuItem.data.name} on ${menuItem.data.servedOn}.`
            : 'Add the label first. Next you will confirm the ingredients and record a decision.'
        }
        breadcrumbs={
          <Breadcrumbs
            items={[{ label: 'Cafeteria', to: `${base}/cafeteria` }, { label: 'Review a label' }]}
          />
        }
      />
      <Panel className="max-w-3xl">
        <form className="flex flex-col gap-5" onSubmit={submit} noValidate>
          {error ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 font-semibold">How will you add the label?</legend>
            {SOURCES.map((s) => (
              <label key={s.value} className="flex items-start gap-2">
                <input
                  type="radio"
                  name="source"
                  value={s.value}
                  checked={source === s.value}
                  onChange={() => setSource(s.value)}
                  className="mt-1"
                />
                <span>
                  {s.label} <span className="text-body-sm text-text-muted">{s.hint}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Product name" error={errors.productName}>
              <TextInput value={v.productName} maxLength={200} onChange={set('productName')} />
            </FormField>
            <FormField label="Brand" error={errors.brand}>
              <TextInput value={v.brand} maxLength={120} onChange={set('brand')} />
            </FormField>
          </div>
          {source === 'photo' ? (
            <div className="flex flex-col gap-2">
              <input
                ref={input}
                id={inputId}
                type="file"
                className="sr-only"
                accept={LABEL_MIME_TYPES.join(',')}
                onChange={onPhoto}
                aria-label="Label photo"
                tabIndex={-1}
              />
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  variant="secondary"
                  icon={Camera}
                  loading={photoState.status === 'uploading'}
                  onClick={() => input.current?.click()}
                >
                  {photo ? 'Replace photo' : 'Choose photo'}
                </Button>
                <span className="text-body-sm text-text-muted">
                  PNG or JPEG up to {formatBytes(LABEL_MAX_BYTES)}. Include the full ingredient list and any
                  allergen statement.
                </span>
              </div>
              <p
                role="status"
                className={cx(
                  'text-body-sm',
                  photoState.status === 'done' ? 'text-teal-700' : 'text-text-muted',
                )}
              >
                {photoState.status === 'uploading' || photoState.status === 'done' ? photoState.message : ''}
              </p>
              {photoState.status === 'error' ? (
                <InlineAlert tone="danger">{photoState.message}</InlineAlert>
              ) : null}
              {errors.imageFileId ? (
                <p className="text-body-sm font-medium text-red-700">{errors.imageFileId}</p>
              ) : null}
            </div>
          ) : (
            <FormField
              label="Ingredient list"
              required={source === 'pasted'}
              hint="Include any “contains” or “may contain” statements."
              error={errors.rawText}
            >
              <TextArea value={v.rawText} rows={8} maxLength={12000} onChange={set('rawText')} />
            </FormField>
          )}
          <p className="text-body-sm text-text-muted">
            {source === 'manual'
              ? 'AI is not used for typed labels.'
              : school.settings?.aiEnabled === false
                ? 'AI help is turned off for this school. You will type the ingredients yourself.'
                : 'If AI help is available it prepares a draft. Student names and numbers are removed before anything is sent, and you check every word.'}
          </p>
          <div>
            <Button type="submit" loading={busy}>
              Continue
            </Button>
          </div>
        </form>
      </Panel>
    </>
  );
}
