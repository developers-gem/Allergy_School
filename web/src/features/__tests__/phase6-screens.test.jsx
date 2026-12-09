import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ToastProvider } from '../../components/ui/index.js';
import { SchoolContext, makeCan } from '../../lib/school.jsx';
import { ApiError, api } from '../../lib/api.js';
import { CoursePage } from '../training/CoursePage.jsx';
import { PlanQuestionPage } from '../plan-questions/PlanQuestionPage.jsx';
import { TranslationReviewPage } from '../translations/TranslationReviewPage.jsx';
import { PlanQuestionsPanel, TranslatedPlanPanel } from '../family/FamilyPlanPanels.jsx';
import { NotificationsPage } from '../notifications/NotificationsPage.jsx';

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

describe('training course (learner)', () => {
  const course = {
    id: 'c1',
    title: 'Allergy awareness (fictional)',
    category: 'allergy_awareness',
    description: '',
    renewalIntervalMonths: 12,
    passMark: 80,
    version: 1,
    modules: [
      {
        id: 'm1',
        title: 'Basics',
        body: 'Fictional text.',
        durationMinutes: 5,
        questions: [
          {
            id: 'q1',
            prompt: 'First step?',
            options: [
              { id: 'a', text: 'Wait' },
              { id: 'b', text: 'Follow the plan' },
            ],
            multiple: false,
          },
          {
            id: 'q2',
            prompt: 'Signs?',
            options: [
              { id: 'a', text: 'Hives' },
              { id: 'b', text: 'Swelling' },
              { id: 'c', text: 'Yawning' },
            ],
            multiple: true,
          },
        ],
      },
    ],
  };
  it('sends the chosen options and shows only the score and the completion record', async () => {
    mockApi.mockImplementation(async (path, opts) => {
      if (opts?.method === 'POST')
        return {
          score: 100,
          passed: true,
          correctCount: 2,
          questionCount: 2,
          passMark: 80,
          completion: { id: 'comp1', recordNumber: 'TRN-2026-000001', expiresOn: '2027-12-09' },
        };
      return course;
    });
    renderWith(<CoursePage />, {
      path: '/s/sch1/training/courses/:courseId',
      route: '/s/sch1/training/courses/c1',
    });
    const user = userEvent.setup();
    await user.click(await screen.findByLabelText('Follow the plan'));
    await user.click(screen.getByLabelText('Hives'));
    await user.click(screen.getByLabelText('Swelling'));
    expect(screen.getByText(/choose all that apply/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Submit answers' }));
    await waitFor(() =>
      expect(mockApi).toHaveBeenCalledWith('/schools/sch1/training/courses/c1/attempts', {
        method: 'POST',
        body: {
          answers: [
            { questionId: 'q1', optionIds: ['b'] },
            { questionId: 'q2', optionIds: ['a', 'b'] },
          ],
        },
      }),
    );
    expect(await screen.findByText('You passed')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'TRN-2026-000001' })).toHaveAttribute(
      'href',
      '/s/sch1/training/completions/comp1',
    );
  });
});

const planQuestion = (extra = {}) => ({
  id: 'pq1',
  studentId: 's1',
  student: { id: 's1', firstName: 'Juniper', lastName: 'Fictional', preferredName: '' },
  askedBy: { id: 'u1', name: 'Taylor Guardian' },
  question: 'What about trouble breathing?',
  language: 'en',
  status: 'submitted',
  createdAt: '2026-12-09T10:00:00Z',
  plan: {
    versionId: 'v1',
    versionNumber: 1,
    sections: [
      {
        key: 'warning_signs',
        title: 'Warning signs',
        paragraphs: [{ pid: 'p_1', text: 'Trouble breathing.' }],
      },
    ],
  },
  planChanged: false,
  draft: null,
  answer: null,
  closedReason: '',
  closedAt: null,
  ...extra,
});

describe('plan question review (nurse)', () => {
  it('saves an answer with citations, and allows release only once saved', async () => {
    let current = planQuestion();
    mockApi.mockImplementation(async (path, opts) => {
      if (opts?.method === 'PUT') {
        current = planQuestion({
          status: 'drafted',
          draft: {
            planVersionId: 'v1',
            ...opts.body,
            ai: null,
            aiRun: null,
            editedAt: '2026-12-09T11:00:00Z',
          },
        });
        return current;
      }
      if (path.endsWith('/release'))
        return planQuestion({
          status: 'released',
          answer: {
            text: 'x',
            notInPlan: false,
            citations: [],
            releasedAt: '2026-12-09T12:00:00Z',
            releasedBy: 'n1',
          },
        });
      return current;
    });
    renderWith(<PlanQuestionPage />, {
      permissions: ['planQuestion.draft', 'planQuestion.release'],
      path: '/s/sch1/plan-questions/:questionId',
      route: '/s/sch1/plan-questions/pq1',
    });
    const user = userEvent.setup();
    const release = await screen.findByRole('button', { name: 'Release to family' });
    expect(release).toBeDisabled();
    await user.type(screen.getByLabelText(/Answer to the family/), 'The plan lists trouble breathing.');
    await user.click(screen.getByRole('checkbox', { name: /Cite this paragraph/ }));
    await user.click(screen.getByRole('button', { name: 'Save answer' }));
    await waitFor(() =>
      expect(mockApi).toHaveBeenCalledWith('/schools/sch1/plan-questions/pq1/draft', {
        method: 'PUT',
        body: { text: 'The plan lists trouble breathing.', citations: ['p_1'], notInPlan: false },
      }),
    );
    await waitFor(() => expect(screen.getByRole('button', { name: 'Release to family' })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: 'Release to family' }));
    await waitFor(() =>
      expect(mockApi).toHaveBeenCalledWith('/schools/sch1/plan-questions/pq1/release', { method: 'POST' }),
    );
  });

  it('marks the AI suggestion as unreviewed, and explains when AI is off', async () => {
    mockApi.mockImplementation(async (path, opts) => {
      if (opts?.method === 'POST')
        return { aiStatus: 'disabled', aiErrorCode: 'AI_DISABLED_FOR_SCHOOL', question: planQuestion() };
      return planQuestion({
        status: 'drafted',
        draft: {
          planVersionId: 'v1',
          text: 'AI text',
          citations: ['p_1'],
          notInPlan: false,
          ai: { answer: 'AI text', citations: ['p_1'], notInPlan: false, reviewNotes: [] },
          aiRun: { provider: 'mock', model: 'mock-1', promptVersion: 'plan-answer@1', status: 'succeeded' },
          editedAt: null,
        },
      });
    });
    renderWith(<PlanQuestionPage />, {
      permissions: ['planQuestion.draft'],
      path: '/q/:questionId',
      route: '/q/pq1',
    });
    expect(await screen.findByRole('heading', { name: 'AI suggestion: not reviewed' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Release to family' })).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Ask AI again' }));
    expect(await screen.findByText(/AI help is turned off/)).toBeInTheDocument();
  });
});

describe('translation review', () => {
  const translation = {
    id: 't1',
    studentId: 's1',
    planVersionId: 'v1',
    language: 'es',
    languageName: 'Spanish',
    direction: 'ltr',
    status: 'draft',
    paragraphCount: 1,
    flaggedCount: 1,
    emptyCount: 0,
    current: true,
    blockers: ['p_1'],
    aiRun: { provider: 'mock', model: 'mock-1', promptVersion: 'plan-translation@1', status: 'succeeded' },
    aiReviewNotes: [],
    createdAt: '2026-12-09T10:00:00Z',
    updatedAt: '2026-12-09T10:00:00Z',
    paragraphs: [
      {
        pid: 'p_1',
        sectionKey: 'response_steps',
        kind: 'paragraph',
        sourceText: 'Give 0.15 mg.',
        aiText: 'Dé 1.5 mg.',
        finalText: 'Dé 1.5 mg.',
        flags: ['numbers'],
        override: null,
      },
    ],
  };
  it('shows fidelity flags, requires a reason to accept one, and reports why approval is blocked', async () => {
    mockApi.mockImplementation(async (path, opts) => {
      if (path.endsWith('/approve'))
        throw new ApiError(
          409,
          'TRANSLATION_BLOCKED',
          'Every paragraph needs text, and every fidelity flag must be fixed or accepted with a reason.',
        );
      if (path.endsWith('/override'))
        return {
          ...translation,
          blockers: [],
          paragraphs: [
            {
              ...translation.paragraphs[0],
              override: {
                reason: opts.body.reason,
                by: 'n1',
                at: '2026-12-09T11:00:00Z',
                flags: ['numbers'],
              },
            },
          ],
        };
      return translation;
    });
    renderWith(<TranslationReviewPage />, {
      permissions: ['translation.generate', 'translation.approve'],
      path: '/t/:translationId',
      route: '/t/t1',
    });
    const user = userEvent.setup();
    expect(await screen.findByText('Numbers differ from the original')).toBeInTheDocument();
    expect(screen.getByText(/1 paragraph needs attention/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Approve translation' }));
    await user.click(await screen.findByRole('button', { name: 'Approve' }));
    expect(await screen.findByText('Not ready to approve')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Accept as written/ }));
    await user.click(screen.getByRole('button', { name: 'Accept with reason' }));
    expect(mockApi).not.toHaveBeenCalledWith(expect.stringMatching(/override$/), expect.anything());
    await user.type(screen.getByLabelText(/Why is this correct/), 'Local decimal style checked by reviewer');
    await user.click(screen.getByRole('button', { name: 'Accept with reason' }));
    await waitFor(() =>
      expect(mockApi).toHaveBeenCalledWith('/schools/sch1/plan-translations/t1/paragraphs/p_1/override', {
        method: 'POST',
        body: { reason: 'Local decimal style checked by reviewer' },
      }),
    );
    expect(await screen.findByText(/Accepted by a reviewer/)).toBeInTheDocument();
  });
});

describe('family plan panels', () => {
  it('lists questions with released answers and sends new ones', async () => {
    mockApi.mockImplementation(async (path, opts) => {
      if (opts?.method === 'POST') return {};
      return [
        {
          id: 'q1',
          question: 'Where is the auto-injector?',
          language: 'en',
          status: 'answered',
          answer: {
            text: 'In the nurse office.',
            notInPlan: false,
            citations: [{ pid: 'p1', text: 'Kept in the nurse office.' }],
            releasedAt: '2026-12-09T10:00:00Z',
          },
          closedReason: '',
          createdAt: '2026-12-09T09:00:00Z',
        },
        {
          id: 'q2',
          question: 'Can she bring cake?',
          language: 'en',
          status: 'waiting',
          answer: null,
          closedReason: '',
          createdAt: '2026-12-09T09:30:00Z',
        },
      ];
    });
    renderWith(<PlanQuestionsPanel studentId="s1" />);
    expect(await screen.findByText('In the nurse office.')).toBeInTheDocument();
    expect(screen.getByText('Kept in the nurse office.')).toBeInTheDocument();
    expect(screen.getByText('Waiting for the nurse')).toBeInTheDocument();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/Your question/), 'Is the plan the same on trips?');
    await user.click(screen.getByRole('button', { name: 'Send question' }));
    await waitFor(() =>
      expect(mockApi).toHaveBeenCalledWith('/schools/sch1/family/students/s1/plan-questions', {
        method: 'POST',
        body: { question: 'Is the plan the same on trips?', language: 'en' },
      }),
    );
  });

  it('shows a released translation with its language and the official-version notice', async () => {
    mockApi.mockResolvedValue([
      {
        id: 't1',
        language: 'ar',
        languageName: 'Arabic',
        direction: 'rtl',
        releasedAt: '2026-12-09T10:00:00Z',
        sections: [
          {
            key: 'warning_signs',
            title: 'علامات التحذير',
            paragraphs: [{ pid: 'p1', text: 'صعوبة في التنفس' }],
          },
        ],
      },
    ]);
    renderWith(<TranslatedPlanPanel studentId="s1" />);
    const article = await screen.findByRole('article', { name: 'Plan in Arabic' });
    expect(article).toHaveAttribute('dir', 'rtl');
    expect(article).toHaveAttribute('lang', 'ar');
    expect(screen.getByText(/The English plan above is the official version/)).toBeInTheDocument();
  });
});

describe('notifications', () => {
  it('marks a notification read and follows its link', async () => {
    mockApi.mockImplementation(async (path) => {
      if (path.endsWith('/notification-preferences'))
        return {
          types: [{ type: 'message_received', title: 'You have a new message', email: true, inApp: true }],
        };
      if (path.endsWith('/read')) return { id: 'n1', readAt: '2026-12-09T10:00:00Z' };
      return {
        data: [
          {
            id: 'n1',
            type: 'message_received',
            title: 'You have a new message',
            body: 'Open Messages to read it.',
            link: '/s/sch1/messages/t1',
            readAt: null,
            createdAt: '2026-12-09T10:00:00Z',
          },
        ],
        meta: { page: 1, limit: 20, total: 1, unread: 1 },
      };
    });
    renderWith(<NotificationsPage />);
    const user = userEvent.setup();
    expect(await screen.findByRole('checkbox', { name: /By email: You have a new message/ })).toBeChecked();
    await user.click(await screen.findByRole('button', { name: /You have a new message/ }));
    await waitFor(() =>
      expect(mockApi).toHaveBeenCalledWith('/schools/sch1/notifications/n1/read', { method: 'POST' }),
    );
    expect(await screen.findByText('Navigated')).toBeInTheDocument();
  });
});
