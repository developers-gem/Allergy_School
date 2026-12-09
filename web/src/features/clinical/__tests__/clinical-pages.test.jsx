import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ToastProvider } from '../../../components/ui/index.js';
import { SchoolContext, makeCan } from '../../../lib/school.jsx';
import { ApiError, api } from '../../../lib/api.js';
import { AllergiesTab } from '../AllergiesTab.jsx';
import { PlanTab } from '../PlanTab.jsx';
import { ChildDetailPage } from '../ChildDetailPage.jsx';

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
const student = { id: 'stu1', firstName: 'Ada', lastName: 'Example', studentNumber: 'DEMO-0001' };

function renderWith(ui, { permissions, path = '/', route = '/' }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <MemoryRouter initialEntries={[route]}>
          <SchoolContext.Provider value={{ school, can: makeCan(permissions), base: '/s/sch1' }}>
            <Routes>
              <Route path={path} element={ui} />
            </Routes>
          </SchoolContext.Provider>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

const allergy = (extra = {}) => ({
  id: 'aaaaaaaaaaaaaaaaaaaaaaa1',
  allergenLabel: 'Peanut',
  category: 'food',
  recordedSeverity: { asRecorded: '', level: 'severe' },
  documentedSymptoms: 'Hives',
  avoidanceInstructions: 'Peanut-free table',
  verificationStatus: 'verified',
  ...extra,
});

beforeEach(() => {
  mockApi.mockReset();
});

describe('AllergiesTab', () => {
  it('gives teachers a read-only list with a reminder that only verified records are shown', async () => {
    mockApi.mockResolvedValue([allergy()]);
    renderWith(<AllergiesTab student={student} />, { permissions: ['student.read', 'plan.read'] });
    expect(await screen.findByRole('heading', { name: 'Peanut' })).toBeInTheDocument();
    expect(screen.getByText(/allergies the school nurse has verified/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /add allergy|edit|verify|remove/i })).toBeNull();
    expect(mockApi).toHaveBeenCalledWith('/schools/sch1/students/stu1/allergies');
  });
  it('lets a nurse verify a record and refreshes the list', async () => {
    mockApi.mockImplementation(async (path, opts) => {
      if (opts?.method === 'POST') return allergy({ verificationStatus: 'verified' });
      return [
        allergy({
          verificationStatus: 'unverified',
          exposureNotes: '',
          source: 'parent_report',
          history: [],
        }),
      ];
    });
    renderWith(<AllergiesTab student={student} />, {
      permissions: ['student.read', 'allergy.write', 'allergy.verify'],
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Verify Peanut' }));
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));
    await waitFor(() =>
      expect(mockApi).toHaveBeenCalledWith(
        '/schools/sch1/students/stu1/allergies/aaaaaaaaaaaaaaaaaaaaaaa1/verification',
        {
          method: 'POST',
          body: { decision: 'verified', note: '' },
        },
      ),
    );
  });
  it('validates the add form with the shared schema before calling the API', async () => {
    mockApi.mockResolvedValue([]);
    renderWith(<AllergiesTab student={student} />, { permissions: ['student.read', 'allergy.write'] });
    await userEvent.click(await screen.findByRole('button', { name: 'Add allergy' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getAllByRole('button', { name: 'Add allergy' }).at(-1));
    expect(mockApi.mock.calls.filter(([, o]) => o?.method === 'POST')).toHaveLength(0);
  });
});

describe('PlanTab', () => {
  it('shows staff an empty state when there is no approved plan', async () => {
    mockApi.mockResolvedValue({ status: 'none', current: null });
    renderWith(<PlanTab student={student} />, { permissions: ['student.read', 'plan.read'] });
    expect(await screen.findByText('No approved emergency plan')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /print/i })).toBeNull();
  });
  it('shows clinical staff the open draft separately from the approved plan', async () => {
    const content = (t) => ({
      sections: [
        { key: 'response_steps', title: 'What to do', paragraphs: [{ pid: 'p_aaaaaaaa', text: t }] },
      ],
    });
    mockApi.mockResolvedValue({
      id: 'plan1',
      status: 'approved',
      nextReviewDate: '2099-01-01',
      current: {
        id: 'v1',
        versionNumber: 1,
        status: 'approved',
        content: content('Approved text'),
        structured: {},
        sourceDocumentIds: [],
      },
      open: {
        id: 'v2',
        versionNumber: 2,
        status: 'submitted',
        content: content('Draft text'),
        structured: {},
        sourceDocumentIds: [],
      },
      versions: [
        { id: 'v2', versionNumber: 2, status: 'submitted', createdAt: '2026-01-02T00:00:00Z' },
        {
          id: 'v1',
          versionNumber: 1,
          status: 'approved',
          createdAt: '2026-01-01T00:00:00Z',
          approvedAt: '2026-01-01T00:00:00Z',
        },
      ],
    });
    renderWith(<PlanTab student={student} />, {
      permissions: ['student.read', 'plan.read', 'plan.draft', 'plan.approve'],
    });
    expect(await screen.findByText('Approved text')).toBeInTheDocument();
    expect(screen.getByText('Draft text')).toBeInTheDocument();
    expect(screen.getByText(/Teachers and families do not see it/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Compare with approved' }));
    expect(screen.getByText('0 added, 1 changed, 0 removed.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByRole('dialog', { name: 'Approve version 2' })).toBeInTheDocument();
  });
});

describe('ChildDetailPage (family)', () => {
  const family = (extra = {}) => ({
    student: { id: 'stu1', firstName: 'Ada', lastName: 'Example', preferredName: '', grade: '5' },
    relationship: 'parent',
    canSubmitUpdates: true,
    allergies: [allergy()],
    plan: { status: 'none', current: null },
    changeRequests: [],
    ...extra,
  });
  const at = {
    path: '/s/:schoolId/children/:studentId',
    route: '/s/sch1/children/stu1',
    permissions: ['school.read'],
  };

  it('sends a change request for review instead of editing the record', async () => {
    mockApi.mockImplementation(async (path, opts) => (opts?.method === 'POST' ? { id: 'cr1' } : family()));
    renderWith(<ChildDetailPage />, at);
    await userEvent.click(await screen.findByRole('button', { name: 'Suggest a change to Peanut' }));
    const dialog = await screen.findByRole('dialog');
    const avoid = within(dialog).getByLabelText('How to avoid exposure');
    await userEvent.clear(avoid);
    await userEvent.type(avoid, 'Also no peanut oil');
    await userEvent.click(screen.getByRole('button', { name: 'Send for review' }));
    await waitFor(() => expect(mockApi.mock.calls.some(([, o]) => o?.method === 'POST')).toBe(true));
    const [path, opts] = mockApi.mock.calls.find(([, o]) => o?.method === 'POST');
    expect(path).toBe('/schools/sch1/family/students/stu1/change-requests');
    expect(opts.body).toMatchObject({
      kind: 'update',
      allergyRecordId: 'aaaaaaaaaaaaaaaaaaaaaaa1',
      proposed: { avoidanceInstructions: 'Also no peanut oil' },
    });
    expect(opts.body.proposed).not.toHaveProperty('source');
  });
  it('requires a reason to ask for a removal', async () => {
    mockApi.mockResolvedValue(family());
    renderWith(<ChildDetailPage />, at);
    await userEvent.click(await screen.findByRole('button', { name: 'Ask to remove Peanut' }));
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Send for review' }),
    );
    expect(await screen.findByText('Tell the nurse why this should be removed.')).toBeInTheDocument();
    expect(mockApi.mock.calls.filter(([, o]) => o?.method === 'POST')).toHaveLength(0);
  });
  it('is view-only when the school turned off updates, and shows the nurse’s decisions', async () => {
    mockApi.mockResolvedValue(
      family({
        canSubmitUpdates: false,
        changeRequests: [
          {
            id: 'cr1',
            kind: 'add',
            allergenLabel: 'Egg',
            status: 'declined',
            reviewerNotes: 'Please send the form',
            createdAt: '2026-01-01T00:00:00Z',
          },
        ],
      }),
    );
    renderWith(<ChildDetailPage />, at);
    expect(await screen.findByText(/set your account to view only/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /suggest a change|tell the nurse/i })).toBeNull();
    expect(screen.getByText('Nurse’s note: Please send the form')).toBeInTheDocument();
  });
  it('explains when a child is not linked', async () => {
    mockApi.mockImplementation(() => Promise.reject(new ApiError(404, 'NOT_FOUND', 'Not found.')));
    renderWith(<ChildDetailPage />, at);
    expect(
      await screen.findByText('This child is not linked to your account in this school.'),
    ).toBeInTheDocument();
  });
});
