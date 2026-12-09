import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ToastProvider } from '../../../components/ui/index.js';
import { SchoolContext, makeCan } from '../../../lib/school.jsx';
import { ApiError, api } from '../../../lib/api.js';
import { schoolNav } from '../../../lib/navigation.js';
import { AIDraftFrame } from '../AIDraftFrame.jsx';
import { ReviewPage } from '../ReviewPage.jsx';
import { EscalationsPage } from '../EscalationsPage.jsx';
import { MenuPage } from '../MenuPage.jsx';
import { NewLabelPage } from '../NewLabelPage.jsx';

vi.mock('../../../lib/api.js', async (orig) => ({ ...(await orig()), api: vi.fn() }));
const mockApi = /** @type {import('vitest').Mock} */ (/** @type {unknown} */ (api));

const school = {
  id: 'sch1',
  name: 'Fictional School',
  timezone: 'UTC',
  status: 'active',
  myRoles: [],
  myPermissions: [],
};
const CAF = ['cafeteria.review', 'cafeteria.decide'];

function renderWith(ui, { permissions = CAF, path = '/', route = '/' } = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <MemoryRouter initialEntries={[route]}>
          <SchoolContext.Provider value={{ school, can: makeCan(permissions), base: '/s/sch1' }}>
            <Routes>
              <Route path={path} element={ui} />
              <Route path="*" element={<p>Navigated</p>} />
            </Routes>
          </SchoolContext.Provider>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

const run = {
  task: 'ingredient_extraction',
  provider: 'mock',
  model: 'mock-1',
  promptVersion: 'ingredient-extraction@1',
  status: 'succeeded',
  completedAt: '2026-12-09T10:00:00Z',
};
const draft = {
  productName: 'Bar',
  ingredients: 'Oats, peanuts',
  allergenStatement: 'Contains peanuts.',
  readable: true,
  warnings: ['Check the full original label.'],
  possibleAllergens: [{ allergen: 'Peanut', evidence: 'peanuts', kind: 'contains' }],
};
const baseReview = (extra = {}) => ({
  id: 'rev1',
  labelId: 'lab1',
  menuItemId: null,
  status: 'ready_for_review',
  aiDraft: null,
  aiRun: null,
  confirmed: null,
  matches: [],
  decisionId: null,
  createdAt: '2026-12-09T10:00:00Z',
  label: {
    id: 'lab1',
    source: 'pasted',
    productName: '',
    brand: '',
    rawText: 'Oats, peanuts',
    imageFileId: null,
  },
  ...extra,
});
const confirmed = {
  productName: 'Bar',
  ingredientsText: 'Oats, peanuts',
  allergenStatement: '',
  readable: true,
  acknowledgedAiDraft: true,
  confirmedAt: '2026-12-09T10:05:00Z',
};
const match = {
  studentId: 's1',
  displayName: 'Ada E.',
  classroom: 'Room 21',
  allergen: 'Peanut',
  term: 'peanuts',
  evidenceText: 'Oats, peanuts',
  kind: 'ingredient',
  source: 'deterministic',
};

beforeEach(() => {
  mockApi.mockReset();
});

describe('AIDraftFrame', () => {
  it('marks the draft as unreviewed and shows its provenance', () => {
    render(<AIDraftFrame draft={draft} run={run} timeZone="UTC" />);
    expect(screen.getByRole('heading', { name: /AI draft: not reviewed/ })).toBeInTheDocument();
    expect(screen.getByText('Draft only')).toBeInTheDocument();
    expect(screen.getByText(/ingredient-extraction@1/)).toBeInTheDocument();
    expect(screen.getByText(/never decides anything/)).toBeInTheDocument();
  });

  it('explains when there is no draft (AI off or output rejected)', () => {
    const { rerender } = render(
      <AIDraftFrame draft={null} run={{ ...run, status: 'disabled' }} timeZone="UTC" />,
    );
    expect(screen.getByText(/AI help is turned off/)).toBeInTheDocument();
    rerender(<AIDraftFrame draft={null} run={{ ...run, status: 'rejected_validation' }} timeZone="UTC" />);
    expect(screen.getByText(/did not pass our checks/)).toBeInTheDocument();
  });
});

describe('ReviewPage', () => {
  const page = (permissions = CAF) =>
    renderWith(<ReviewPage />, { permissions, path: '/r/:reviewId', route: '/r/rev1' });

  it('requires acknowledging the AI draft before confirming, and copies the draft only on request', async () => {
    mockApi.mockResolvedValueOnce(baseReview({ aiDraft: draft, aiRun: run }));
    page();
    const ingredients = await screen.findByLabelText(/^Ingredients/);
    expect(ingredients).toHaveValue('Oats, peanuts');
    await userEvent.clear(ingredients);
    await userEvent.click(screen.getByRole('button', { name: 'Copy AI draft into the form' }));
    expect(ingredients).toHaveValue('Oats, peanuts');
    expect(screen.getByLabelText(/^Allergen statement/)).toHaveValue('Contains peanuts.');
    await userEvent.click(screen.getByRole('button', { name: 'Confirm and check allergies' }));
    expect(await screen.findByText('Confirm that you checked the AI draft.')).toBeInTheDocument();
    expect(mockApi).toHaveBeenCalledTimes(1);

    mockApi.mockResolvedValue(baseReview());
    await userEvent.click(screen.getByRole('checkbox', { name: /I checked the AI draft/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /I read the whole label/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirm and check allergies' }));
    await waitFor(() =>
      expect(mockApi).toHaveBeenCalledWith('/schools/sch1/cafeteria/reviews/rev1/confirm', {
        method: 'POST',
        body: expect.objectContaining({
          acknowledgedAiDraft: true,
          readable: true,
          allergenStatement: 'Contains peanuts.',
        }),
      }),
    );
  });

  it('shows matches with the minimal projection and blocks "no allergen identified"', async () => {
    mockApi.mockResolvedValueOnce(baseReview({ status: 'confirmed', confirmed, matches: [match] }));
    page();
    expect(await screen.findByText('1 possible allergen match')).toBeInTheDocument();
    expect(screen.getByText('Ada E.')).toBeInTheDocument();
    const none = screen.getByRole('radio', { name: /No listed allergen found/ });
    expect(none).toBeDisabled();
    expect(screen.getByText(/allergen matches were found/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\bsafe\b/i);
  });

  it('reuses the idempotency key when the same decision is retried after an error', async () => {
    mockApi.mockResolvedValueOnce(baseReview({ status: 'confirmed', confirmed, matches: [match] }));
    page();
    await userEvent.click(await screen.findByRole('radio', { name: /Escalated to the school nurse/ }));
    mockApi.mockRejectedValueOnce(new ApiError(503, 'UNAVAILABLE', 'Try again.'));
    await userEvent.click(screen.getByRole('button', { name: 'Escalate to the nurse' }));
    expect(await screen.findByText('Try again.')).toBeInTheDocument();
    const decision = {
      id: 'd1',
      reference: 'CAF-2026-000001',
      decision: 'escalated_to_nurse',
      decidedAt: '2026-12-09T10:10:00Z',
      notes: '',
      escalation: { status: 'open', resolutionNotes: '' },
    };
    mockApi.mockImplementation((p) =>
      Promise.resolve(
        p.endsWith('/decision') || p.includes('/decisions/')
          ? decision
          : baseReview({ status: 'escalated', confirmed, matches: [match], decisionId: 'd1' }),
      ),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Escalate to the nurse' }));
    const posts = mockApi.mock.calls.filter(([p]) => p.endsWith('/decision'));
    await waitFor(() => expect(posts.length).toBe(2));
    const keys = mockApi.mock.calls
      .filter(([p]) => p.endsWith('/decision'))
      .map(([, o]) => o.body.idempotencyKey);
    expect(keys[0]).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
    expect(keys[1]).toBe(keys[0]);
  });

  it('hides the decision form from people without cafeteria.decide', async () => {
    mockApi.mockResolvedValueOnce(baseReview({ status: 'confirmed', confirmed, matches: [] }));
    page(['cafeteria.review']);
    expect(await screen.findByText(/No verified allergy matched/)).toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  });
});

describe('EscalationsPage', () => {
  it('requires resolution notes and resolves', async () => {
    const esc = {
      id: 'd1',
      reviewId: 'rev1',
      reference: 'CAF-2026-000001',
      decision: 'escalated_to_nurse',
      notes: 'Please check',
      snapshot: {
        productName: 'Granola',
        ingredientsText: 'Oats',
        allergenStatement: 'May contain peanuts.',
        readable: true,
      },
      escalation: { status: 'open', openedAt: '2026-12-09T10:00:00Z', resolutionNotes: '' },
      matches: [{ ...match, kind: 'cross_contact' }],
    };
    mockApi.mockResolvedValue({ data: [esc], meta: { page: 1, limit: 25, total: 1, totalPages: 1 } });
    renderWith(<EscalationsPage />, { permissions: ['escalation.resolve'] });
    await userEvent.click(await screen.findByRole('button', { name: 'Open escalation CAF-2026-000001' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/May contain \/ shared equipment/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Resolve' }));
    expect(mockApi.mock.calls.some(([p]) => p.endsWith('/resolve'))).toBe(false);
    await userEvent.type(within(dialog).getByLabelText(/^Resolution/), 'Do not serve.');
    mockApi.mockResolvedValueOnce({ ...esc, escalation: { ...esc.escalation, status: 'resolved' } });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Resolve' }));
    await waitFor(() =>
      expect(mockApi).toHaveBeenCalledWith('/schools/sch1/cafeteria/escalations/d1/resolve', {
        method: 'POST',
        body: { resolutionNotes: 'Do not serve.' },
      }),
    );
  });
});

describe('MenuPage and NewLabelPage', () => {
  it('lists menu items with their latest decision and the allergen-only roster', async () => {
    mockApi.mockImplementation((path) => {
      if (path.endsWith('/roster'))
        return Promise.resolve([
          { studentId: 's1', displayName: 'Ada E.', classroom: 'Room 21', allergens: ['Peanut'] },
        ]);
      return Promise.resolve({
        data: [
          {
            id: 'm1',
            name: 'Noodle bowl',
            servedOn: '2026-12-10',
            mealPeriod: 'lunch',
            declaredAllergens: ['Soy'],
            latestDecision: { decision: 'potential_allergen', reference: 'CAF-2026-000002' },
          },
        ],
        meta: { page: 1, limit: 50, total: 1, totalPages: 1 },
      });
    });
    renderWith(<MenuPage />);
    expect(await screen.findByText('Noodle bowl')).toBeInTheDocument();
    expect(screen.getByText('Potential allergen')).toBeInTheDocument();
    expect(await screen.findByText('Ada E.')).toBeInTheDocument();
    expect(screen.getByText('Peanut')).toBeInTheDocument();
  });

  it('submits a pasted label and opens the review', async () => {
    mockApi.mockResolvedValueOnce({ label: { id: 'lab1' }, review: { id: 'rev1' } });
    renderWith(<NewLabelPage />);
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Paste the ingredient list.')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/^Ingredient list/), 'Oats, peanuts');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() =>
      expect(mockApi).toHaveBeenCalledWith('/schools/sch1/cafeteria/labels', {
        method: 'POST',
        body: expect.objectContaining({ source: 'pasted', rawText: 'Oats, peanuts' }),
      }),
    );
    expect(await screen.findByText('Navigated')).toBeInTheDocument();
  });

  it('uploads a label photo through the file service with no student link', async () => {
    const upload = vi.fn().mockResolvedValue({ id: 'ffffffffffffffffffffff01', filename: 'label.png' });
    mockApi.mockResolvedValueOnce({ label: { id: 'lab1' }, review: { id: 'rev1' } });
    renderWith(<NewLabelPage upload={upload} />);
    await userEvent.click(screen.getByRole('radio', { name: /Photo of the label/ }));
    const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'label.png', { type: 'image/png' });
    await userEvent.upload(screen.getByLabelText('Label photo'), file);
    expect(await screen.findByText('label.png uploaded.')).toBeInTheDocument();
    expect(upload).toHaveBeenCalledWith('sch1', { file, purpose: 'cafeteria_label', studentId: undefined });
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() =>
      expect(mockApi).toHaveBeenCalledWith('/schools/sch1/cafeteria/labels', {
        method: 'POST',
        body: expect.objectContaining({ source: 'photo', imageFileId: 'ffffffffffffffffffffff01' }),
      }),
    );
  });
});

describe('navigation', () => {
  it('shows cafeteria screens by permission', () => {
    const labels = (perms, roles) =>
      schoolNav('/s/x', makeCan(perms), roles).flatMap((s) => s.items.map((i) => i.label));
    expect(labels(['cafeteria.review'], ['cafeteria'])).toEqual(
      expect.arrayContaining(['Menu', 'Label reviews']),
    );
    expect(labels(['cafeteria.review'], ['cafeteria'])).not.toContain('Cafeteria escalations');
    expect(labels(['escalation.resolve'], ['nurse'])).toContain('Cafeteria escalations');
    expect(labels(['student.read'], ['teacher'])).not.toContain('Menu');
  });
});

describe('isoDay', () => {
  it('uses the school time zone, not the viewer’s', async () => {
    const { isoDay } = await import('../hooks.js');
    const at = new Date('2026-12-09T05:30:00Z');
    expect(isoDay(0, 'UTC', at)).toBe('2026-12-09');
    expect(isoDay(0, 'America/Chicago', at)).toBe('2026-12-08');
    expect(isoDay(6, 'America/Chicago', at)).toBe('2026-12-14');
    expect(isoDay(1, 'UTC', new Date('2026-12-31T12:00:00Z'))).toBe('2027-01-01');
  });
});
