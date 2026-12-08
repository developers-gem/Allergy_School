import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '../../../lib/api.js';
import { Button, ConfirmDialog, DataTable, FormField, QueryState, StatusChip, TextInput } from '../index.js';

describe('Button', () => {
  it('is disabled and busy while loading', () => {
    render(<Button loading>Save</Button>);
    const b = screen.getByRole('button', { name: /save/i });
    expect(b).toBeDisabled();
    expect(b).toHaveAttribute('aria-busy', 'true');
  });
  it('calls onClick', async () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Go</Button>);
    await userEvent.click(screen.getByRole('button', { name: 'Go' }));
    expect(onClick).toHaveBeenCalledOnce();
  });
});

describe('FormField', () => {
  it('links label, hint and error to the control', () => {
    render(
      <FormField label="Email" hint="Work address" error="Enter a valid email" required>
        <TextInput />
      </FormField>,
    );
    const input = screen.getByLabelText(/email/i);
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAttribute('aria-required', 'true');
    expect(input).toHaveAccessibleDescription(/work address.*enter a valid email/i);
  });
});

describe('StatusChip', () => {
  it('pairs an icon with text', () => {
    const { container } = render(<StatusChip status="suspended" />);
    expect(screen.getByText('Suspended')).toBeInTheDocument();
    expect(container.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
  });
  it('falls back to the raw status', () => {
    render(<StatusChip status="mystery" />);
    expect(screen.getByText('mystery')).toBeInTheDocument();
  });
});

describe('DataTable', () => {
  const rows = [
    { id: '1', name: 'Ada', grade: '3' },
    { id: '2', name: 'Ben', grade: '5' },
  ];
  const columns = [
    { key: 'name', header: 'Name' },
    { key: 'grade', header: 'Grade' },
  ];
  it('renders a captioned table with column headers', () => {
    render(<DataTable caption="Students" columns={columns} rows={rows} />);
    expect(screen.getByRole('table', { name: 'Students' })).toBeInTheDocument();
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Name', 'Grade']);
    expect(screen.getAllByRole('row')).toHaveLength(3);
  });
  it('makes the first cell a keyboard-reachable button when rows open', async () => {
    const onRowClick = vi.fn();
    render(
      <DataTable
        caption="Students"
        columns={columns}
        rows={rows}
        onRowClick={onRowClick}
        rowLabel={(r) => `Open ${r.name}`}
      />,
    );
    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'Open Ada' })).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(onRowClick).toHaveBeenCalledWith(rows[0]);
  });
});

describe('ConfirmDialog', () => {
  it('confirms, cancels and shows errors', async () => {
    const onConfirm = vi.fn();
    const onOpenChange = vi.fn();
    render(
      <ConfirmDialog
        open
        onOpenChange={onOpenChange}
        title="Archive Ada?"
        confirmLabel="Archive"
        tone="danger"
        onConfirm={onConfirm}
        error={{ message: 'Nope' }}
      >
        Body text
      </ConfirmDialog>,
    );
    expect(screen.getByRole('alertdialog', { name: 'Archive Ada?' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Nope');
    await userEvent.click(screen.getByRole('button', { name: 'Archive' }));
    expect(onConfirm).toHaveBeenCalledOnce();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe('QueryState', () => {
  const base = { isPending: false, isError: false, data: [], error: null, refetch: vi.fn() };
  it('shows loading, error, empty and data states', () => {
    const { rerender } = render(<QueryState query={{ ...base, isPending: true }}>{() => 'DATA'}</QueryState>);
    expect(screen.queryByText('DATA')).toBeNull();
    rerender(
      <QueryState query={{ ...base, isError: true, error: new ApiError(500, 'INTERNAL', 'Boom', [], 'r-9') }}>
        {() => 'DATA'}
      </QueryState>,
    );
    expect(screen.getByText(/boom/i)).toBeInTheDocument();
    expect(screen.getByText(/r-9/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
    rerender(
      <QueryState query={base} empty={(d) => d.length === 0} emptyState={<p>Nothing here</p>}>
        {() => 'DATA'}
      </QueryState>,
    );
    expect(screen.getByText('Nothing here')).toBeInTheDocument();
    rerender(<QueryState query={{ ...base, data: [1] }}>{() => 'DATA'}</QueryState>);
    expect(screen.getByText('DATA')).toBeInTheDocument();
  });
});
