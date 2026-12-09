import { useId, useRef, useState } from 'react';
import { Download, FileText, Paperclip } from 'lucide-react';
import { FILE_MAX_BYTES, FILE_MIME_TYPES } from '@allergy-school/shared';
import { Button, InlineAlert, cx } from '../../components/ui/index.js';
import { formatBytes } from './labels.jsx';
import { openFile, uploadFile } from './hooks.js';

const TYPE_NAMES = { 'application/pdf': 'PDF', 'image/png': 'PNG', 'image/jpeg': 'JPEG' };

/** Client-side pre-check; the server checks again (including the file's real signature). */
export function checkFile(file) {
  if (!FILE_MIME_TYPES.includes(file.type)) return 'Choose a PDF, PNG or JPEG file.';
  if (file.size === 0) return 'This file is empty.';
  if (file.size > FILE_MAX_BYTES) return `Files can be up to ${formatBytes(FILE_MAX_BYTES)}.`;
  return null;
}

/**
 * Upload a supporting document through a short-lived signed URL.
 * @param {{ schoolId: string, studentId?: string, purpose: 'allergy_document'|'plan_document'|'task_attachment', onUploaded: (file: any) => void, label?: string, upload?: typeof uploadFile }} props
 */
export function FileUploader({
  schoolId,
  studentId,
  purpose,
  onUploaded,
  label = 'Attach a document',
  upload = uploadFile,
}) {
  const id = useId();
  const input = useRef(/** @type {HTMLInputElement|null} */ (null));
  const [state, setState] = useState(
    /** @type {{ status: 'idle'|'uploading'|'error'|'done', message?: string }} */ ({ status: 'idle' }),
  );

  const onChange = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const problem = checkFile(file);
    if (problem) {
      setState({ status: 'error', message: problem });
      return;
    }
    setState({ status: 'uploading', message: `Uploading ${file.name}…` });
    try {
      const done = await upload(schoolId, { file, purpose, studentId });
      setState({ status: 'done', message: `${done.filename} uploaded.` });
      onUploaded(done);
    } catch (err) {
      setState({ status: 'error', message: err.message || 'The upload failed.' });
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <input
        ref={input}
        id={id}
        type="file"
        className="sr-only"
        accept={FILE_MIME_TYPES.join(',')}
        onChange={onChange}
        aria-label={label}
        aria-describedby={`${id}-hint`}
        tabIndex={-1}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          icon={Paperclip}
          loading={state.status === 'uploading'}
          onClick={() => input.current?.click()}
        >
          {label}
        </Button>
        <span id={`${id}-hint`} className="text-body-sm text-text-muted">
          {FILE_MIME_TYPES.map((t) => TYPE_NAMES[t]).join(', ')} up to {formatBytes(FILE_MAX_BYTES)}
        </span>
      </div>
      <p
        role="status"
        className={cx('text-body-sm', state.status === 'done' ? 'text-teal-700' : 'text-text-muted')}
      >
        {state.status === 'uploading' || state.status === 'done' ? state.message : ''}
      </p>
      {state.status === 'error' ? <InlineAlert tone="danger">{state.message}</InlineAlert> : null}
    </div>
  );
}

/**
 * Documents with a button that fetches a one-minute download link on demand.
 * @param {{ schoolId: string, files: any[], onRemove?: (f: any) => void, open?: typeof openFile }} props
 */
export function FileList({ schoolId, files, onRemove, open = openFile }) {
  const [error, setError] = useState(/** @type {string|null} */ (null));
  if (!files.length) return null;
  return (
    <div className="flex flex-col gap-2">
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      <ul className="flex flex-col gap-2">
        {files.map((f) => (
          <li
            key={f.id}
            className="flex flex-wrap items-center gap-3 rounded-md border border-border px-3 py-2"
          >
            <FileText aria-hidden="true" className="size-4 text-text-muted" />
            <span className="min-w-0 flex-1 truncate">
              {f.filename ?? 'Document'}
              {f.sizeBytes ? (
                <span className="text-body-sm text-text-muted"> · {formatBytes(f.sizeBytes)}</span>
              ) : null}
            </span>
            <Button
              type="button"
              variant="tertiary"
              size="sm"
              icon={Download}
              onClick={() => open(schoolId, f.id).catch((e) => setError(e.message))}
            >
              Open <span className="sr-only">{f.filename}</span>
            </Button>
            {onRemove ? (
              <Button type="button" variant="tertiary" size="sm" onClick={() => onRemove(f)}>
                Remove <span className="sr-only">{f.filename}</span>
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
