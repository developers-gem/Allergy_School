import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ToastProvider } from '../../components/ui/index.js';
import { SchoolContext, makeCan } from '../../lib/school.jsx';
import { api } from '../../lib/api.js';
import { EmergencyPage } from '../incidents/EmergencyPage.jsx';
import { IncidentPage } from '../incidents/IncidentPage.jsx';
import { FamilyIncidentsPanel } from '../incidents/FamilyIncidentsPanel.jsx';
import { DrillsPage } from '../incidents/DrillsPage.jsx';

vi.mock('../../lib/api.js', async (orig) => ({ ...(await orig()), api: vi.fn() }));
const mockApi = /** @type {import('vitest').Mock} */ (/** @type {unknown} */ (api));

const school = {
  id: 'sch1',
  name: 'Fictional School',
  timezone: 'UTC',
  status: 'active',
  myRoles: [],
  myPermissions: [],
};

function renderWith(ui, { permissions = [], path = '/', route = '/' } = {}) {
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

beforeEach(() => {
  mockApi.mockReset();
});

const event = (seq, type, extra = {}) => ({
  id: `e${seq}`,
  seq,
  type,
  occurredAt: `2026-12-09T12:0${seq}:00Z`,
  recordedAt: `2026-12-09T12:0${seq}:00Z`,
  recordedBy: { id: 'u1', name: 'Taylor Teacher' },
  device: '',
  to: '',
  text: '',
  correctsSeq: null,
  ...extra,
});
const incident = (extra = {}) => ({
  id: 'i1',
  reference: 'INC-2026-000001',
  mode: 'live',
  category: 'emergency_response',
  status: 'active',
  location: 'Lunch hall',
  occurredAt: '2026-12-09T12:00:00Z',
  startedAt: '2026-12-09T12:00:00Z',
  endedAt: null,
  signedAt: null,
  startedBy: { id: 'u1', name: 'Taylor Teacher' },
  endedBy: null,
  student: { id: 's1', firstName: 'Juniper', lastName: 'Fictional', preferredName: '', grade: '3' },
  eventCount: 1,
  reportStatus: 'none',
  events: [event(1, 'started')],
  report: null,
  addenda: [],
  canReview: false,
  canRecord: true,
  canEnd: true,
  ...extra,
});

describe('emergency mode', () => {
  const view = {
    incident: incident(),
    access: 'normal',
    plan: {
      versionId: 'v1',
      versionNumber: 2,
      approvedAt: null,
      sections: [
        {
          key: 'response_steps',
          title: 'What to do',
          paragraphs: [{ pid: 'p1', text: 'Give the auto-injector.' }],
        },
      ],
    },
    allergies: [{ allergen: 'Peanut', category: 'food' }],
    contacts: [{ name: 'Pat Contactperson', relationship: 'parent', phone: '555-0123', priority: 1 }],
  };

  it('shows the plan as a checklist and records a step with one tap, using server time', async () => {
    mockApi.mockImplementation(async (path, opts) => {
      if (opts?.method === 'POST') return { event: event(2, 'emergency_services_called'), duplicate: false };
      return view;
    });
    renderWith(<EmergencyPage />, {
      path: '/emergency/:incidentId',
      route: '/emergency/i1',
      permissions: ['incident.report'],
    });
    expect(await screen.findByRole('heading', { level: 1, name: 'Juniper Fictional' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Give the auto-injector.' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Call Pat Contactperson \(parent\): 555-0123/ })).toHaveAttribute(
      'href',
      'tel:5550123',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Emergency services called' }));
    await waitFor(() =>
      expect(mockApi).toHaveBeenCalledWith('/schools/sch1/incidents/i1/events', {
        method: 'POST',
        body: { type: 'emergency_services_called', clientEventId: expect.any(String) },
      }),
    );
  });

  it('keeps steps on screen when the network is down', async () => {
    mockApi.mockImplementation(async (path, opts) => {
      if (opts?.method === 'POST') throw new TypeError('Failed to fetch');
      return view;
    });
    renderWith(<EmergencyPage />, {
      path: '/emergency/:incidentId',
      route: '/emergency/i1',
      permissions: ['incident.report'],
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Family contacted' }));
    expect(await screen.findByText('1 step waiting to be sent. Keep this screen open.')).toBeInTheDocument();
    expect(screen.getByText(/Family contacted \(waiting to be sent\)/)).toBeInTheDocument();
  });

  it('asks who took over before recording a handover', async () => {
    mockApi.mockImplementation(async () => view);
    renderWith(<EmergencyPage />, {
      path: '/emergency/:incidentId',
      route: '/emergency/i1',
      permissions: ['incident.report'],
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Handed over' }));
    await userEvent.click(screen.getByRole('button', { name: 'Record now' }));
    expect(await screen.findByText('Say who took over.')).toBeInTheDocument();
    expect(mockApi).toHaveBeenCalledTimes(1);
  });
});

describe('incident report', () => {
  const draft = {
    status: 'draft',
    category: 'emergency_response',
    location: 'Lunch hall',
    sections: [{ key: 'timeline', text: 'At 12:01, emergency mode was started.', eventRefs: ['1'] }],
    followUps: [],
    missingInformation: ['Whether the nurse attended is not recorded.'],
    familySummary: '',
    signedAt: null,
    signedBy: null,
    attestation: '',
    eventCountAtSigning: null,
    editedAt: null,
    ai: {
      sections: [
        { key: 'timeline', sentences: [{ text: 'At 12:01, emergency mode was started.', eventRefs: ['1'] }] },
      ],
      followUps: [],
      missingInformation: ['Whether the nurse attended is not recorded.'],
      reviewNotes: [],
      eventCount: 2,
    },
    aiRun: {
      provider: 'mock',
      model: 'mock-1',
      promptVersion: 'incident-report@1',
      completedAt: '2026-12-09T13:00:00Z',
    },
  };

  it('shows the unreviewed AI draft with citations and only lets the nurse sign saved text', async () => {
    mockApi.mockResolvedValue(
      incident({
        status: 'ended',
        canReview: true,
        canEnd: false,
        events: [event(1, 'started'), event(2, 'ended')],
        report: draft,
      }),
    );
    renderWith(<IncidentPage />, {
      path: '/incidents/:incidentId',
      route: '/incidents/i1',
      permissions: ['incident.report', 'incident.review'],
    });
    expect(await screen.findByRole('heading', { name: 'AI draft: not reviewed' })).toBeInTheDocument();
    expect(screen.getByText('(Entries 1)')).toBeInTheDocument();
    const sign = screen.getByRole('button', { name: 'Sign report' });
    expect(sign).toBeEnabled();
    await userEvent.type(screen.getByRole('textbox', { name: 'Overview' }), 'Nurse text.');
    expect(sign).toBeDisabled();
    expect(screen.getByText('Save your changes before signing.')).toBeInTheDocument();
  });

  it('shows staff who are not reviewers that the nurse is writing the report', async () => {
    mockApi.mockResolvedValue(incident({ status: 'ended', canEnd: false }));
    renderWith(<IncidentPage />, {
      path: '/incidents/:incidentId',
      route: '/incidents/i1',
      permissions: ['incident.report'],
    });
    expect(
      await screen.findByText('The school nurse is reviewing this incident and will write the report.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Draft the report/ })).not.toBeInTheDocument();
  });
});

describe('family incident notice', () => {
  it('shows only what the school shared', async () => {
    mockApi.mockResolvedValue([
      {
        id: 'i1',
        reference: 'INC-2026-000001',
        occurredAt: '2026-12-09T12:00:00Z',
        status: 'reviewed',
        summary: 'The school followed the approved plan.',
        reviewedAt: '2026-12-09T15:00:00Z',
        updates: [{ text: 'The nurse called you on Monday.', createdAt: '2026-12-10T09:00:00Z' }],
      },
      {
        id: 'i2',
        reference: 'INC-2026-000002',
        occurredAt: '2026-12-11T12:00:00Z',
        status: 'in_review',
        summary: null,
        reviewedAt: null,
        updates: [],
      },
    ]);
    renderWith(<FamilyIncidentsPanel studentId="s1" />);
    expect(await screen.findByText('The school followed the approved plan.')).toBeInTheDocument();
    expect(screen.getByText('The nurse called you on Monday.')).toBeInTheDocument();
    expect(screen.getByText('The school is reviewing it')).toBeInTheDocument();
    expect(screen.getByText('The school will contact you and may share a summary here.')).toBeInTheDocument();
  });
});

describe('drills', () => {
  it('lets drill managers record or cancel scheduled drills', async () => {
    mockApi.mockResolvedValue({
      data: [
        {
          id: 'd1',
          classroom: { id: 'r1', name: 'Room 21' },
          scheduledFor: '2026-12-01',
          scenario: 'Lunch-time response',
          status: 'overdue',
          completedOn: null,
          durationMinutes: null,
          participantCount: null,
          notes: '',
          recordedBy: null,
          cancelledReason: '',
        },
      ],
      meta: { page: 1, pages: 1, total: 1, limit: 25 },
    });
    renderWith(<DrillsPage />, { permissions: ['drill.read', 'drill.manage'] });
    const record = await screen.findByRole('button', { name: /^Record\s?: Room 21, 2026-12-01$/ });
    expect(screen.getByRole('cell', { name: 'Overdue' })).toBeInTheDocument();
    await userEvent.click(record);
    expect(await screen.findByRole('dialog', { name: 'Record a drill' })).toBeInTheDocument();
  });

  it('is read-only without drill.manage', async () => {
    mockApi.mockResolvedValue({ data: [], meta: { page: 1, pages: 0, total: 0, limit: 25 } });
    renderWith(<DrillsPage />, { permissions: ['drill.read'] });
    expect(await screen.findByText('No drills here')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Schedule a drill' })).not.toBeInTheDocument();
  });
});
