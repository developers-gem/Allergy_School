import { lazy, Suspense } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ApiError } from './lib/api.js';
import { AuthProvider } from './lib/auth.jsx';
import { ToastProvider } from './components/ui/index.js';
import { AppStatus } from './components/AppStatus.jsx';
import { FullPageLoading, RequireAuth, RootRoute, NotFoundPage } from './features/routing.jsx';
import { LoginPage } from './features/auth/LoginPage.jsx';
import { SchoolLayout } from './features/school/SchoolLayout.jsx';
import { EmergencyPage } from './features/incidents/EmergencyPage.jsx';

// Pages load on first use (smaller first download). Sign-in, the school layout and emergency mode stay
// in the main bundle so they never wait for an extra download; the service worker precaches the rest.
const ForgotPasswordPage = lazy(() =>
  import('./features/auth/PasswordPages.jsx').then((m) => ({ default: m.ForgotPasswordPage })),
);
const ResetPasswordPage = lazy(() =>
  import('./features/auth/PasswordPages.jsx').then((m) => ({ default: m.ResetPasswordPage })),
);
const VerifyEmailPage = lazy(() =>
  import('./features/auth/PasswordPages.jsx').then((m) => ({ default: m.VerifyEmailPage })),
);
const AcceptInvitationPage = lazy(() =>
  import('./features/auth/AcceptInvitationPage.jsx').then((m) => ({ default: m.AcceptInvitationPage })),
);
const LandingPage = lazy(() =>
  import('./features/public/LandingPage.jsx').then((m) => ({ default: m.LandingPage })),
);
const AccountPage = lazy(() =>
  import('./features/account/AccountPage.jsx').then((m) => ({ default: m.AccountPage })),
);
const PlatformLayout = lazy(() =>
  import('./features/platform/PlatformPages.jsx').then((m) => ({ default: m.PlatformLayout })),
);
const PlatformSchoolsPage = lazy(() =>
  import('./features/platform/PlatformPages.jsx').then((m) => ({ default: m.PlatformSchoolsPage })),
);
const PlatformSchoolPage = lazy(() =>
  import('./features/platform/PlatformPages.jsx').then((m) => ({ default: m.PlatformSchoolPage })),
);
const PlatformUsersPage = lazy(() =>
  import('./features/platform/PlatformPages.jsx').then((m) => ({ default: m.PlatformUsersPage })),
);
const PlatformAuditPage = lazy(() =>
  import('./features/platform/PlatformPages.jsx').then((m) => ({ default: m.PlatformAuditPage })),
);
const OverviewPage = lazy(() =>
  import('./features/school/OverviewPage.jsx').then((m) => ({ default: m.OverviewPage })),
);
const SettingsPage = lazy(() =>
  import('./features/school/SettingsPage.jsx').then((m) => ({ default: m.SettingsPage })),
);
const StructurePage = lazy(() =>
  import('./features/school/StructurePage.jsx').then((m) => ({ default: m.StructurePage })),
);
const RolesPage = lazy(() =>
  import('./features/school/RolesPage.jsx').then((m) => ({ default: m.RolesPage })),
);
const StaffPage = lazy(() =>
  import('./features/people/PeoplePages.jsx').then((m) => ({ default: m.StaffPage })),
);
const FamiliesPage = lazy(() =>
  import('./features/people/PeoplePages.jsx').then((m) => ({ default: m.FamiliesPage })),
);
const InvitationsPage = lazy(() =>
  import('./features/people/InvitationsPage.jsx').then((m) => ({ default: m.InvitationsPage })),
);
const StudentsPage = lazy(() =>
  import('./features/students/StudentsPage.jsx').then((m) => ({ default: m.StudentsPage })),
);
const StudentWorkspace = lazy(() =>
  import('./features/students/StudentWorkspace.jsx').then((m) => ({ default: m.StudentWorkspace })),
);
const MyChildrenPage = lazy(() =>
  import('./features/students/MyChildrenPage.jsx').then((m) => ({ default: m.MyChildrenPage })),
);
const AuditPage = lazy(() =>
  import('./features/audit/AuditPage.jsx').then((m) => ({ default: m.AuditPage })),
);
const ChildDetailPage = lazy(() =>
  import('./features/clinical/ChildDetailPage.jsx').then((m) => ({ default: m.ChildDetailPage })),
);
const ReviewQueuePage = lazy(() =>
  import('./features/clinical/ReviewQueuePage.jsx').then((m) => ({ default: m.ReviewQueuePage })),
);
const PlansWorklistPage = lazy(() =>
  import('./features/clinical/PlansWorklistPage.jsx').then((m) => ({ default: m.PlansWorklistPage })),
);
const MenuPage = lazy(() =>
  import('./features/cafeteria/MenuPage.jsx').then((m) => ({ default: m.MenuPage })),
);
const NewLabelPage = lazy(() =>
  import('./features/cafeteria/NewLabelPage.jsx').then((m) => ({ default: m.NewLabelPage })),
);
const ReviewPage = lazy(() =>
  import('./features/cafeteria/ReviewPage.jsx').then((m) => ({ default: m.ReviewPage })),
);
const ReviewsPage = lazy(() =>
  import('./features/cafeteria/ReviewPage.jsx').then((m) => ({ default: m.ReviewsPage })),
);
const EscalationsPage = lazy(() =>
  import('./features/cafeteria/EscalationsPage.jsx').then((m) => ({ default: m.EscalationsPage })),
);
const PrintPlanPage = lazy(() =>
  import('./features/clinical/PrintPlanPage.jsx').then((m) => ({ default: m.PrintPlanPage })),
);
const NotificationsPage = lazy(() =>
  import('./features/notifications/NotificationsPage.jsx').then((m) => ({ default: m.NotificationsPage })),
);
const MessagesPage = lazy(() =>
  import('./features/messages/MessagesPage.jsx').then((m) => ({ default: m.MessagesPage })),
);
const MyTrainingPage = lazy(() =>
  import('./features/training/MyTrainingPage.jsx').then((m) => ({ default: m.MyTrainingPage })),
);
const CoursePage = lazy(() =>
  import('./features/training/CoursePage.jsx').then((m) => ({ default: m.CoursePage })),
);
const CompletionPage = lazy(() =>
  import('./features/training/CompletionPage.jsx').then((m) => ({ default: m.CompletionPage })),
);
const TrainingAdminPage = lazy(() =>
  import('./features/training/TrainingAdminPage.jsx').then((m) => ({ default: m.TrainingAdminPage })),
);
const PlanQuestionsPage = lazy(() =>
  import('./features/plan-questions/PlanQuestionsPage.jsx').then((m) => ({ default: m.PlanQuestionsPage })),
);
const IncidentsPage = lazy(() =>
  import('./features/incidents/IncidentsPage.jsx').then((m) => ({ default: m.IncidentsPage })),
);
const IncidentPage = lazy(() =>
  import('./features/incidents/IncidentPage.jsx').then((m) => ({ default: m.IncidentPage })),
);
const DrillsPage = lazy(() =>
  import('./features/incidents/DrillsPage.jsx').then((m) => ({ default: m.DrillsPage })),
);
const PlanQuestionPage = lazy(() =>
  import('./features/plan-questions/PlanQuestionPage.jsx').then((m) => ({ default: m.PlanQuestionPage })),
);
const TranslationReviewPage = lazy(() =>
  import('./features/translations/TranslationReviewPage.jsx').then((m) => ({
    default: m.TranslationReviewPage,
  })),
);
const AnalyticsPage = lazy(() =>
  import('./features/analytics/AnalyticsPage.jsx').then((m) => ({ default: m.AnalyticsPage })),
);
const TasksPage = lazy(() =>
  import('./features/tasks/TasksPage.jsx').then((m) => ({ default: m.TasksPage })),
);
const TaskPage = lazy(() => import('./features/tasks/TaskPage.jsx').then((m) => ({ default: m.TaskPage })));
const GuidesPage = lazy(() =>
  import('./features/guidance/GuidesPage.jsx').then((m) => ({ default: m.GuidesPage })),
);
const GuidePage = lazy(() =>
  import('./features/guidance/GuidePage.jsx').then((m) => ({ default: m.GuidePage })),
);
const BriefingsPage = lazy(() =>
  import('./features/guidance/BriefingsPage.jsx').then((m) => ({ default: m.BriefingsPage })),
);
const BriefingPage = lazy(() =>
  import('./features/guidance/BriefingPage.jsx').then((m) => ({ default: m.BriefingPage })),
);
const PlanAssistantPage = lazy(() =>
  import('./features/guidance/PlanAssistantPage.jsx').then((m) => ({ default: m.PlanAssistantPage })),
);
const StaffQuestionPage = lazy(() =>
  import('./features/guidance/StaffQuestionPage.jsx').then((m) => ({ default: m.StaffQuestionPage })),
);
const FamilyDashboardPage = lazy(() =>
  import('./features/family/FamilyDashboardPage.jsx').then((m) => ({ default: m.FamilyDashboardPage })),
);

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        refetchOnWindowFocus: false,
        // Authorization and validation errors will not succeed on retry.
        retry: (count, err) =>
          !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
      },
    },
  });
}

const queryClient = createQueryClient();

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <BrowserRouter>
          <AuthProvider>
            <AppStatus />
            <AppRoutes />
          </AuthProvider>
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  );
}

export function AppRoutes() {
  return (
    <Suspense fallback={<FullPageLoading />}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/verify-email" element={<VerifyEmailPage />} />
        <Route path="/invite/:token" element={<AcceptInvitationPage />} />
        <Route path="/" element={<RootRoute landing={<LandingPage />} />} />
        <Route element={<RequireAuth />}>
          <Route path="/account" element={<AccountPage />} />
          <Route path="/platform" element={<PlatformLayout />}>
            <Route index element={<PlatformSchoolsPage />} />
            <Route path="schools/:id" element={<PlatformSchoolPage />} />
            <Route path="users" element={<PlatformUsersPage />} />
            <Route path="audit" element={<PlatformAuditPage />} />
          </Route>
          <Route path="/s/:schoolId" element={<SchoolLayout />}>
            <Route index element={<OverviewPage />} />
            <Route path="home" element={<FamilyDashboardPage />} />
            <Route path="children" element={<MyChildrenPage />} />
            <Route path="notifications" element={<NotificationsPage />} />
            <Route path="messages" element={<MessagesPage />} />
            <Route path="messages/:threadId" element={<MessagesPage />} />
            <Route path="training" element={<MyTrainingPage />} />
            <Route path="training/courses/:courseId" element={<CoursePage />} />
            <Route path="training/completions/:completionId" element={<CompletionPage />} />
            <Route path="training/manage/*" element={<TrainingAdminPage />} />
            <Route path="incidents" element={<IncidentsPage />} />
            <Route path="incidents/:incidentId" element={<IncidentPage />} />
            <Route path="emergency/:incidentId" element={<EmergencyPage />} />
            <Route path="drills" element={<DrillsPage />} />
            <Route path="analytics" element={<AnalyticsPage />} />
            <Route path="tasks" element={<TasksPage />} />
            <Route path="tasks/:taskId" element={<TaskPage />} />
            <Route path="guides" element={<GuidesPage />} />
            <Route path="guides/:guideId" element={<GuidePage />} />
            <Route path="briefings" element={<BriefingsPage />} />
            <Route path="briefings/:briefingId" element={<BriefingPage />} />
            <Route path="plan-assistant" element={<PlanAssistantPage />} />
            <Route path="plan-assistant/:questionId" element={<StaffQuestionPage />} />
            <Route path="plan-questions" element={<PlanQuestionsPage />} />
            <Route path="plan-questions/:questionId" element={<PlanQuestionPage />} />
            <Route path="translations/:translationId" element={<TranslationReviewPage />} />
            <Route path="children/:studentId" element={<ChildDetailPage />} />
            <Route path="reviews" element={<ReviewQueuePage />} />
            <Route path="plans" element={<PlansWorklistPage />} />
            <Route path="cafeteria" element={<MenuPage />} />
            <Route path="cafeteria/labels/new" element={<NewLabelPage />} />
            <Route path="cafeteria/reviews" element={<ReviewsPage />} />
            <Route path="cafeteria/reviews/:reviewId" element={<ReviewPage />} />
            <Route path="cafeteria/escalations" element={<EscalationsPage />} />
            <Route path="students/:studentId/plan/print" element={<PrintPlanPage />} />
            <Route path="students" element={<StudentsPage />} />
            <Route path="students/:studentId/*" element={<StudentWorkspace />} />
            <Route path="staff" element={<StaffPage />} />
            <Route path="families" element={<FamiliesPage />} />
            <Route path="invitations" element={<InvitationsPage />} />
            <Route path="structure" element={<StructurePage />} />
            <Route path="roles" element={<RolesPage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="audit" element={<AuditPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
          <Route path="*" element={<NotFoundPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}
