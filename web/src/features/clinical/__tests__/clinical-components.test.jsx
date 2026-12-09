import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { VersionDiff } from '../VersionDiff.jsx';
import { Timeline, timelineLabel } from '../Timeline.jsx';
import { FileList, FileUploader, checkFile } from '../FileUploader.jsx';
import { PlanView } from '../PlanView.jsx';
import { ClinicalChip, RecordedSeverity } from '../labels.jsx';

const version = (n, paragraphs, extra = {}) => ({
  id: `v${n}`,
  versionNumber: n,
  status: 'approved',
  content: { sections: [{ key: 'response_steps', title: 'What to do', paragraphs }] },
  structured: { medications: [], physician: { name: '', phone: '', organization: '' } },
  ...extra,
});

describe('VersionDiff', () => {
  it('labels each change in text and hides unchanged paragraphs by default', () => {
    const before = version(1, [
      { pid: 'p_aaaaaaaa', text: 'Call 911' },
      { pid: 'p_bbbbbbbb', text: 'Stay with the student' },
      { pid: 'p_dddddddd', text: 'Old step' },
    ]);
    const after = version(2, [
      { pid: 'p_aaaaaaaa', text: 'Call 911, then the family' },
      { pid: 'p_bbbbbbbb', text: 'Stay with the student' },
      { pid: 'p_cccccccc', text: 'New step' },
    ]);
    render(<VersionDiff before={before} after={after} beforeLabel="Version 1" afterLabel="Version 2" />);
    const region = screen.getByRole('region', { name: 'Changes from Version 1 to Version 2' });
    expect(within(region).getByText('1 added, 1 changed, 1 removed.')).toBeInTheDocument();
    expect(within(region).getByText('Added')).toBeInTheDocument();
    expect(within(region).getByText('Removed')).toBeInTheDocument();
    expect(within(region).getByText('Changed')).toBeInTheDocument();
    expect(within(region).getByText('Call 911').tagName).toBe('DEL');
    expect(within(region).getByText('Call 911, then the family').tagName).toBe('INS');
    expect(within(region).queryByText('Stay with the student')).toBeNull();
  });
  it('says when nothing changed', () => {
    const a = version(1, [{ pid: 'p_aaaaaaaa', text: 'Same' }]);
    render(<VersionDiff before={a} after={{ ...a, versionNumber: 2 }} />);
    expect(screen.getByText('No paragraph changes.')).toBeInTheDocument();
  });
});

describe('Timeline', () => {
  it('shows readable actions, actors and field names, never values', () => {
    render(
      <Timeline
        timeZone="UTC"
        entries={[
          {
            id: '1',
            action: 'allergy.updated',
            at: '2026-03-01T10:00:00Z',
            actorName: 'Riley Nurse',
            changes: ['avoidanceInstructions'],
          },
          {
            id: '2',
            action: 'plan.version_expired',
            at: '2026-03-02T10:00:00Z',
            actorName: 'System',
            changes: [],
          },
        ]}
      />,
    );
    expect(screen.getByText('Allergy edited')).toBeInTheDocument();
    expect(screen.getByText(/Riley Nurse/)).toBeInTheDocument();
    expect(screen.getByText('Fields: Avoidance instructions')).toBeInTheDocument();
    expect(screen.getByText('Plan passed its review date')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });
  it('falls back to a humanized label and handles an empty history', () => {
    expect(timelineLabel('something.new_thing')).toMatch(/something new thing/i);
    render(<Timeline entries={[]} />);
    expect(screen.getByText('Nothing has been recorded yet.')).toBeInTheDocument();
  });
});

const fileOf = (name, type, size) => {
  const f = new File(['x'], name, { type });
  Object.defineProperty(f, 'size', { value: size });
  return f;
};

describe('FileUploader', () => {
  it('pre-checks type and size before contacting the server', () => {
    expect(checkFile(fileOf('a.exe', 'application/x-msdownload', 10))).toMatch(/PDF, PNG or JPEG/);
    expect(checkFile(fileOf('a.pdf', 'application/pdf', 0))).toMatch(/empty/);
    expect(checkFile(fileOf('a.pdf', 'application/pdf', 11 * 1024 * 1024))).toMatch(/up to/);
    expect(checkFile(fileOf('a.pdf', 'application/pdf', 1000))).toBeNull();
  });
  it('rejects a disallowed file without uploading', async () => {
    const upload = vi.fn();
    const { container } = render(
      <FileUploader
        schoolId="s"
        studentId="st"
        purpose="allergy_document"
        onUploaded={vi.fn()}
        upload={upload}
      />,
    );
    const input = /** @type {HTMLInputElement} */ (container.querySelector('input[type=file]'));
    expect(input).toHaveAccessibleName('Attach a document');
    await userEvent.upload(input, fileOf('a.gif', 'image/gif', 100), { applyAccept: false });
    expect(await screen.findByRole('alert')).toHaveTextContent('Choose a PDF, PNG or JPEG file.');
    expect(upload).not.toHaveBeenCalled();
  });
  it('uploads, reports success and hands back the stored file', async () => {
    const stored = { id: 'f1', filename: 'form.pdf', status: 'ready' };
    const upload = vi.fn().mockResolvedValue(stored);
    const onUploaded = vi.fn();
    const { container } = render(
      <FileUploader
        schoolId="s"
        studentId="st"
        purpose="plan_document"
        onUploaded={onUploaded}
        upload={upload}
      />,
    );
    const file = fileOf('form.pdf', 'application/pdf', 2048);
    await userEvent.upload(
      /** @type {HTMLInputElement} */ (container.querySelector('input[type=file]')),
      file,
    );
    expect(await screen.findByText('form.pdf uploaded.')).toBeInTheDocument();
    expect(upload).toHaveBeenCalledWith('s', { file, purpose: 'plan_document', studentId: 'st' });
    expect(onUploaded).toHaveBeenCalledWith(stored);
  });
  it('shows the server’s reason when an upload is refused', async () => {
    const upload = vi.fn().mockRejectedValue(new Error('The file does not match its declared type.'));
    const { container } = render(
      <FileUploader
        schoolId="s"
        studentId="st"
        purpose="plan_document"
        onUploaded={vi.fn()}
        upload={upload}
      />,
    );
    await userEvent.upload(
      /** @type {HTMLInputElement} */ (container.querySelector('input[type=file]')),
      fileOf('x.pdf', 'application/pdf', 10),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('does not match its declared type');
  });
  it('opens files through a fresh link and lets the user remove one', async () => {
    const open = vi.fn().mockResolvedValue(undefined);
    const onRemove = vi.fn();
    render(
      <FileList
        schoolId="s"
        files={[{ id: 'f1', filename: 'form.pdf', sizeBytes: 2048 }]}
        open={open}
        onRemove={onRemove}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Open form.pdf' }));
    expect(open).toHaveBeenCalledWith('s', 'f1');
    await userEvent.click(screen.getByRole('button', { name: 'Remove form.pdf' }));
    expect(onRemove).toHaveBeenCalled();
  });
});

describe('PlanView and labels', () => {
  it('marks an expired plan clearly and keeps paragraph ids as anchors', () => {
    const v = version(3, [{ pid: 'p_aaaaaaaa', text: 'Call 911' }], {
      status: 'expired',
      reviewDate: '2026-01-15',
      approvalDate: '2025-01-15',
      approvingAuthority: { name: 'Dr. Example', credential: 'MD', organization: '' },
    });
    render(<PlanView version={v} />);
    expect(screen.getByText(/passed its review date/)).toBeInTheDocument();
    expect(screen.getByText('Call 911')).toHaveAttribute('id', 'p_aaaaaaaa');
    expect(screen.getByText('Dr. Example, MD')).toBeInTheDocument();
    expect(screen.getByText('Expired')).toBeInTheDocument();
  });
  it('shows severity only as recorded, with an icon and text for status', () => {
    const { container } = render(
      <>
        <RecordedSeverity severity={{ level: 'severe', asRecorded: 'Anaphylaxis risk' }} />
        <RecordedSeverity severity={{ level: 'unspecified', asRecorded: '' }} />
        <ClinicalChip status="pending_review" />
      </>,
    );
    expect(screen.getByText('Severe (as recorded)')).toBeInTheDocument();
    expect(screen.getByText('“Anaphylaxis risk”')).toBeInTheDocument();
    expect(screen.getByText('Not stated on source')).toBeInTheDocument();
    expect(screen.getByText('Needs review')).toBeInTheDocument();
    expect(container.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
  });
});
