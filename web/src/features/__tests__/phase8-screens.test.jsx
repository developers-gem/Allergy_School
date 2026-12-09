import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ToastProvider } from '../../components/ui/index.js';
import { SchoolContext, makeCan } from '../../lib/school.jsx';
import { api, ApiError } from '../../lib/api.js';
import { schoolNav } from '../../lib/navigation.js';
import { AnalyticsPage } from '../analytics/AnalyticsPage.jsx';
import { TasksPage } from '../tasks/TasksPage.jsx';
import { TaskPage } from '../tasks/TaskPage.jsx';
import { GuidePage } from '../guidance/GuidePage.jsx';
import { BriefingPage } from '../guidance/BriefingPage.jsx';
import { PlanAssistantPage } from '../guidance/PlanAssistantPage.jsx';
import { StaffQuestionPage } from '../guidance/StaffQuestionPage.jsx';
import { IncidentPage } from '../incidents/IncidentPage.jsx';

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
const OID = (n) => String(n).padStart(24, 'a');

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

/** Route mocked API calls by method and path; anything unexpected fails the test. */
function routes(table) {
  mockApi.mockImplementation(async (path, opts = {}) => {
    const key = `${opts.method ?? 'GET'} ${path}`;
    const hit = Object.entries(table).find(
      ([k]) => key === k || (k.endsWith('*') && key.startsWith(k.slice(0, -1))),
    );
    if (!hit) throw new Error(`Unexpected call: ${key}`);
    return typeof hit[1] === 'function' ? hit[1](opts) : hit[1];
  });
}
const calls = (method, path) =>
  mockApi.mock.calls.filter(([p, o = {}]) => p === path && (o.method ?? 'GET') === method);

const run = {
  provider: 'mock',
  model: null,
  promptVersion: 'x@1',
  status: 'succeeded',
  completedAt: '2026-12-09T10:00:00Z',
};

beforeEach(() => {
  mockApi.mockReset();
});

describe('navigation', () => {
  const labels = (nav) => nav.flatMap((s) => s.items.map((i) => i.label));
  it('shows Phase 8 sections by permission', () => {
    const teacher = new Set([
      'school.read',
      'task.update_own',
      'plan.read',
      'guide.acknowledge',
      'briefing.receive',
      'staffPlanQuestion.ask',
    ]);
    const t = labels(schoolNav('/s/1', (...p) => p.every((x) => teacher.has(x)), ['teacher']));
    expect(t).toEqual(
      expect.arrayContaining(['Tasks', 'Emergency guides', 'Staff briefings', 'Plan assistant']),
    );
    expect(t).not.toContain('Analytics');
    const cafeteria = new Set(['school.read', 'briefing.receive']);
    const c = labels(schoolNav('/s/1', (...p) => p.every((x) => cafeteria.has(x)), ['cafeteria']));
    expect(c).toContain('Staff briefings');
    expect(c).not.toContain('Emergency guides');
    expect(labels(schoolNav('/s/1', () => true, ['school_admin']))).toEqual(
      expect.arrayContaining(['Analytics', 'Tasks']),
    );
    expect(labels(schoolNav('/s/1', () => true, ['guardian']))).not.toContain('Tasks');
  });
});

describe('analytics dashboard', () => {
  const series = (counts) =>
    counts.map((c, i) => ({
      start: `2026-12-0${i + 1}`,
      end: `2026-12-0${i + 1}`,
      ...(c === null ? { count: null, suppressed: true } : { count: c, suppressed: false }),
    }));
  const summary = {
    range: { key: '7d', start: '2026-12-01', end: '2026-12-03', days: 3, timeZone: 'UTC' },
    bucket: 'day',
    threshold: 5,
    total: { count: 40, suppressed: false },
    categories: [
      {
        category: 'task_completion',
        count: 12,
        suppressed: false,
        subtypes: [{ subtype: 'completed', count: 12, suppressed: false }],
        series: series([6, 0, 6]),
      },
      {
        category: 'incident_report',
        count: null,
        suppressed: true,
        subtypes: [{ subtype: 'signed', count: null, suppressed: true }],
        series: series([null, 0, 0]),
      },
    ],
  };
  it('shows small counts as “Fewer than N”, offers tables, and has no generate button without permission', async () => {
    routes({ 'GET /schools/sch1/analytics/summary': summary });
    renderWith(<AnalyticsPage />, { permissions: ['analytics.read'] });
    expect(await screen.findByRole('heading', { name: 'Completed tasks' })).toBeInTheDocument();
    expect(screen.getAllByText('Fewer than 5').length).toBeGreaterThan(0);
    expect(
      screen.getByRole('img', { name: /Incidents: 3 days, 0 events shown, 1 periods with fewer than 5/ }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Show as tables' }));
    const table = screen.getByRole('table', { name: 'Incidents by day' });
    expect(within(table).getByText('Fewer than 5')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Generate insight' })).not.toBeInTheDocument();
  });

  it('keeps an insight as an unreviewed draft and turns a suggestion into a task', async () => {
    const insight = {
      id: OID(1),
      range: { start: '2026-12-01', end: '2026-12-03', days: 3 },
      threshold: 5,
      evidence: [{ category: 'task_completion', label: 'Completed tasks', suppressed: false, total: 12 }],
      trends: [{ category: 'task_completion', observation: 'Completed tasks totalled 12.' }],
      improvements: [
        {
          category: 'task_completion',
          suggestion: 'Review open follow-ups weekly',
          rationale: '12 tasks were completed.',
        },
      ],
      limitations: ['Counts only.'],
      aiRun: run,
      reviewed: false,
      reviewedAt: null,
      reviewedBy: null,
      convertedTaskIds: [],
    };
    routes({
      'GET /schools/sch1/analytics/summary': summary,
      'GET /schools/sch1/analytics/insights': [insight],
      'POST /schools/sch1/analytics/insights': { aiStatus: 'disabled', insight: null, evidence: [] },
      'GET /schools/sch1/tasks/assignees': [{ userId: OID(9), name: 'Morgan Manager', roles: [] }],
      'GET /schools/sch1/departments': [],
      'POST /schools/sch1/tasks': { id: OID(5) },
      [`POST /schools/sch1/analytics/insights/${OID(1)}/review`]: { ...insight, reviewed: true },
    });
    renderWith(<AnalyticsPage />, { permissions: ['analytics.read', 'insights.generate', 'task.manage'] });
    expect(await screen.findByRole('region', { name: 'AI insight: not reviewed' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Generate insight' }));
    expect(await screen.findByText(/AI help is turned off/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Create a task' }));
    const dialog = await screen.findByRole('dialog', { name: 'New task' });
    expect(within(dialog).getByLabelText(/Title/)).toHaveValue('Review open follow-ups weekly');
    await userEvent.selectOptions(await within(dialog).findByLabelText(/Owner/), OID(9));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create task' }));
    await waitFor(() => expect(calls('POST', '/schools/sch1/tasks')).toHaveLength(1));
    expect(calls('POST', '/schools/sch1/tasks')[0][1].body.source).toEqual({
      kind: 'activity_insight',
      refId: OID(1),
    });

    await userEvent.click(screen.getByRole('button', { name: 'Mark as reviewed' }));
    await waitFor(() =>
      expect(calls('POST', `/schools/sch1/analytics/insights/${OID(1)}/review`)).toHaveLength(1),
    );
  });
});

const task = (extra = {}) => ({
  id: OID(2),
  title: 'Restock the spare auto-injector box',
  description: '',
  source: { kind: 'manual', refId: null },
  owner: { id: OID(3), name: 'Olive Owner' },
  departmentId: null,
  priority: 'high',
  dueDate: '2026-12-01',
  status: 'open',
  overdue: true,
  blockedReason: '',
  completionNotes: '',
  cancelledReason: '',
  commentCount: 0,
  attachmentCount: 0,
  attachments: [],
  createdBy: { id: OID(4), name: 'Morgan Manager' },
  can: {
    edit: false,
    changeStatus: true,
    nextStatuses: ['in_progress', 'blocked', 'completed', 'cancelled'],
    comment: true,
  },
  ...extra,
});

describe('tasks', () => {
  it('does not send an AI review until the non-personal check is confirmed', async () => {
    routes({
      'GET /schools/sch1/tasks': { data: [task()], meta: { page: 1, limit: 25, total: 1, pages: 1 } },
      'GET /schools/sch1/tasks/assignees': [],
      'GET /schools/sch1/tasks/analysis/*': [],
      'POST /schools/sch1/tasks/analysis/blockers': {
        id: 'a1',
        kind: 'blockers',
        asOf: '2026-12-09',
        tasks: [
          {
            taskNumber: 1,
            taskId: OID(2),
            title: 'Restock the spare auto-injector box',
            evidence: { overdue: true },
          },
        ],
        result: {
          blockers: [],
          nextSteps: [
            { suggestion: 'Confirm the supplier date', rationale: 'It is overdue.', taskNumbers: [1] },
          ],
          limitations: ['Task text only.'],
        },
        aiRun: run,
      },
    });
    renderWith(<TasksPage />, { permissions: ['task.manage', 'task.update_own'] });
    await userEvent.click(await screen.findByRole('checkbox', { name: /Select Restock/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Look for shared blockers' }));
    expect(await screen.findByText('Confirm the check before sending.')).toBeInTheDocument();
    expect(calls('POST', '/schools/sch1/tasks/analysis/blockers')).toHaveLength(0);
    await userEvent.click(screen.getByRole('checkbox', { name: /holds no personal or medical details/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Look for shared blockers' }));
    expect(await screen.findByText('Confirm the supplier date')).toBeInTheDocument();
    expect(screen.getByText(/Nothing about the tasks was changed/)).toBeInTheDocument();
    expect(calls('POST', '/schools/sch1/tasks/analysis/blockers')[0][1].body).toEqual({
      taskIds: [OID(2)],
      confirmedNonPersonal: true,
    });
  });

  it('asks why a task is blocked before moving it, and shows the history', async () => {
    routes({
      [`GET /schools/sch1/tasks/${OID(2)}`]: task(),
      [`GET /schools/sch1/tasks/${OID(2)}/comments`]: [],
      [`GET /schools/sch1/tasks/${OID(2)}/history`]: [
        {
          id: 'h1',
          action: 'created',
          actor: { name: 'Morgan Manager' },
          at: '2026-12-01T09:00:00Z',
          note: '',
        },
        {
          id: 'h2',
          action: 'status_changed',
          from: 'open',
          to: 'in_progress',
          actor: { name: 'Olive Owner' },
          at: '2026-12-02T09:00:00Z',
          note: '',
        },
      ],
      [`POST /schools/sch1/tasks/${OID(2)}/status`]: task({ status: 'blocked' }),
    });
    renderWith(<TaskPage />, { path: '/tasks/:taskId', route: `/tasks/${OID(2)}` });
    expect(await screen.findByText('Moved from Open to In progress')).toBeInTheDocument();
    expect(screen.getByText('Overdue')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Mark blocked' }));
    const dialog = await screen.findByRole('alertdialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Mark blocked' }));
    expect(await within(dialog).findByText('Say what is blocking it.')).toBeInTheDocument();
    expect(calls('POST', `/schools/sch1/tasks/${OID(2)}/status`)).toHaveLength(0);
    await userEvent.type(within(dialog).getByLabelText(/What is blocking it/), 'Waiting for the pharmacy');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Mark blocked' }));
    await waitFor(() => expect(calls('POST', `/schools/sch1/tasks/${OID(2)}/status`)).toHaveLength(1));
    expect(calls('POST', `/schools/sch1/tasks/${OID(2)}/status`)[0][1].body).toEqual({
      status: 'blocked',
      note: 'Waiting for the pharmacy',
    });
  });

  it('creates a task from a signed incident follow-up', async () => {
    const inc = {
      id: OID(7),
      reference: 'INC-2026-000001',
      mode: 'live',
      category: 'emergency_response',
      status: 'signed',
      location: 'Lunch hall',
      occurredAt: '2026-12-09T12:00:00Z',
      startedAt: '2026-12-09T12:00:00Z',
      endedAt: '2026-12-09T12:20:00Z',
      signedAt: '2026-12-09T14:00:00Z',
      startedBy: { id: 'u1', name: 'Taylor Teacher' },
      endedBy: { id: 'u1', name: 'Taylor Teacher' },
      student: { id: 's1', firstName: 'Juniper', lastName: 'Fictional', preferredName: '', grade: '3' },
      eventCount: 1,
      reportStatus: 'signed',
      events: [],
      report: {
        status: 'signed',
        signedBy: { name: 'Nia Nurse' },
        signedAt: '2026-12-09T14:00:00Z',
        eventCountAtSigning: 1,
        attestation: 'I reviewed this report.',
        sections: [],
        followUps: [{ category: 'review_documentation', text: 'Check the plan copy in the lunch hall' }],
        missingInformation: [],
        familySummary: '',
      },
      addenda: [],
      canReview: true,
      canRecord: false,
      canEnd: false,
    };
    routes({
      [`GET /schools/sch1/incidents/${OID(7)}`]: inc,
      'GET /schools/sch1/tasks/assignees': [{ userId: OID(3), name: 'Olive Owner', roles: [] }],
      'GET /schools/sch1/departments': [],
      'POST /schools/sch1/tasks': { id: OID(2) },
    });
    renderWith(<IncidentPage />, {
      permissions: ['incident.review', 'task.manage'],
      path: '/incidents/:incidentId',
      route: `/incidents/${OID(7)}`,
    });
    await screen.findByText('Check the plan copy in the lunch hall');
    await userEvent.click(screen.getByRole('button', { name: /^Create task/ }));
    const dialog = await screen.findByRole('dialog', { name: 'New task' });
    expect(within(dialog).getByLabelText(/Details/)).toHaveValue('Check the plan copy in the lunch hall');
    await userEvent.selectOptions(await within(dialog).findByLabelText(/Owner/), OID(3));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create task' }));
    await waitFor(() => expect(calls('POST', '/schools/sch1/tasks')).toHaveLength(1));
    expect(calls('POST', '/schools/sch1/tasks')[0][1].body.source).toEqual({
      kind: 'incident',
      refId: OID(7),
    });
  });
});

describe('guides and briefings', () => {
  it('lets staff acknowledge an approved guide', async () => {
    const guide = {
      id: 'g1',
      student: { id: 's1', name: 'Juniper Fictional' },
      status: 'approved',
      planVersionNumber: 2,
      planChanged: false,
      sections: [{ title: 'Response actions', paragraphs: [{ pid: 'p1', text: 'Give the auto-injector.' }] }],
      approvedAt: '2026-12-08T10:00:00Z',
      approvedBy: 'Nia Nurse',
      acknowledgedAt: null,
      can: { edit: false, approve: false, acknowledge: true },
      acknowledgements: [],
    };
    let current = guide;
    routes({
      'GET /schools/sch1/emergency-guides/g1': () => current,
      'POST /schools/sch1/emergency-guides/g1/acknowledge': () => {
        current = {
          ...guide,
          acknowledgedAt: '2026-12-09T10:00:00Z',
          can: { ...guide.can, acknowledge: false },
        };
        return current;
      },
    });
    renderWith(<GuidePage />, { path: '/guides/:guideId', route: '/guides/g1' });
    expect(await screen.findByText('Give the auto-injector.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'I have read this guide' }));
    expect(await screen.findByText(/You confirmed you read this guide/)).toBeInTheDocument();
  });

  it('needs the nurse confirmation before approving a briefing', async () => {
    const briefing = {
      id: 'b1',
      student: { id: 's1', name: 'Juniper Fictional' },
      targetRole: 'Cafeteria staff',
      status: 'draft',
      planVersionNumber: 2,
      planChanged: false,
      paragraphs: [{ pid: 'p1', focus: 'Direct role responsibility', text: 'Check every label.' }],
      ai: null,
      aiRun: null,
      recipients: [],
      can: { edit: true, approve: true, distribute: false, acknowledge: false },
    };
    let current = briefing;
    routes({
      'GET /schools/sch1/staff-briefings/b1': () => current,
      'POST /schools/sch1/staff-briefings/b1/approve': () => {
        current = {
          ...briefing,
          status: 'nurse_approved',
          can: { edit: false, approve: false, distribute: true, acknowledge: false },
        };
        return current;
      },
      'GET /schools/sch1/staff-briefings/recipients': [
        { userId: OID(8), name: 'Casey Cafeteria', roles: ['cafeteria'], title: '' },
      ],
    });
    renderWith(<BriefingPage />, { path: '/briefings/:briefingId', route: '/briefings/b1' });
    await userEvent.click(await screen.findByRole('button', { name: 'Approve briefing' }));
    const dialog = await screen.findByRole('alertdialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve' }));
    expect(await within(dialog).findByText('Confirm the check to approve.')).toBeInTheDocument();
    expect(calls('POST', '/schools/sch1/staff-briefings/b1/approve')).toHaveLength(0);
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /I am the school nurse/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve' }));
    expect(await screen.findByRole('heading', { name: 'Send to staff' })).toBeInTheDocument();
    expect(calls('POST', '/schools/sch1/staff-briefings/b1/approve')[0][1].body).toEqual({
      confirmedNurse: true,
    });
  });
});

describe('plan assistant', () => {
  it('shows a cited, unreviewed draft and lets the asker send it to the nurse', async () => {
    const q = {
      id: 'q1',
      student: { id: 's1', name: 'Juniper Fictional' },
      question: 'Where is the auto-injector kept?',
      status: 'private_draft',
      askedBy: { id: 'u1', name: 'Taylor Teacher' },
      planVersionNumber: 2,
      planChanged: false,
      draft: {
        answer: 'In the office cabinet.',
        notInPlan: false,
        reviewNotes: [],
        citations: [{ pid: 'p2', text: 'The auto-injector is kept in the office cabinet.' }],
      },
      aiRun: run,
      review: null,
      plan: null,
      createdAt: '2026-12-09T10:00:00Z',
      can: { submit: true, review: false },
    };
    let current = q;
    routes({
      'GET /schools/sch1/staff-plan-questions/q1': () => current,
      'POST /schools/sch1/staff-plan-questions/q1/submit': () => {
        current = { ...q, status: 'submitted', can: { submit: false, review: false } };
        return current;
      },
    });
    renderWith(<StaffQuestionPage />, { path: '/plan-assistant/:questionId', route: '/plan-assistant/q1' });
    const frame = await screen.findByRole('region', { name: 'AI draft answer: not reviewed by the nurse' });
    expect(within(frame).getByText('The auto-injector is kept in the office cabinet.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Ask the nurse to review' }));
    expect(await screen.findByText('Waiting for the nurse')).toBeInTheDocument();
  });

  it('explains that the assistant is off during an active emergency', async () => {
    routes({
      'GET /schools/sch1/staff-plan-questions': {
        data: [],
        meta: { page: 1, limit: 10, total: 0, pages: 0 },
      },
      'GET /schools/sch1/students': [
        {
          id: OID(6),
          firstName: 'Juniper',
          lastName: 'Fictional',
          preferredName: '',
          grade: '3',
          studentNumber: 'F-1',
        },
      ],
      'POST /schools/sch1/staff-plan-questions': () => {
        throw new ApiError(
          409,
          'INCIDENT_ACTIVE',
          'An emergency is active for this student. Follow the approved plan in emergency mode.',
        );
      },
    });
    renderWith(<PlanAssistantPage />, { permissions: ['staffPlanQuestion.ask'] });
    await userEvent.type(screen.getByRole('searchbox'), 'Jun');
    await userEvent.click(await screen.findByRole('button', { name: /Juniper/ }));
    await userEvent.type(screen.getByLabelText(/Your question/), 'What should I do?');
    await userEvent.click(screen.getByRole('button', { name: 'Ask' }));
    expect(await screen.findByText('An emergency is active for this student')).toBeInTheDocument();
  });
});
