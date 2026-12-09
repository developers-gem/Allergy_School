import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ApiError } from './lib/api.js';
import { AuthProvider } from './lib/auth.jsx';
import { ToastProvider } from './components/ui/index.js';
import { RequireAuth, HomeRedirect, NotFoundPage } from './features/routing.jsx';
import { LoginPage } from './features/auth/LoginPage.jsx';
import { ForgotPasswordPage, ResetPasswordPage, VerifyEmailPage } from './features/auth/PasswordPages.jsx';
import { AcceptInvitationPage } from './features/auth/AcceptInvitationPage.jsx';
import { AccountPage } from './features/account/AccountPage.jsx';
import {
  PlatformLayout,
  PlatformSchoolsPage,
  PlatformSchoolPage,
  PlatformUsersPage,
  PlatformAuditPage,
} from './features/platform/PlatformPages.jsx';
import { SchoolLayout } from './features/school/SchoolLayout.jsx';
import { OverviewPage } from './features/school/OverviewPage.jsx';
import { SettingsPage } from './features/school/SettingsPage.jsx';
import { StructurePage } from './features/school/StructurePage.jsx';
import { RolesPage } from './features/school/RolesPage.jsx';
import { StaffPage, FamiliesPage } from './features/people/PeoplePages.jsx';
import { InvitationsPage } from './features/people/InvitationsPage.jsx';
import { StudentsPage } from './features/students/StudentsPage.jsx';
import { StudentWorkspace } from './features/students/StudentWorkspace.jsx';
import { MyChildrenPage } from './features/students/MyChildrenPage.jsx';
import { AuditPage } from './features/audit/AuditPage.jsx';
import { ChildDetailPage } from './features/clinical/ChildDetailPage.jsx';
import { ReviewQueuePage } from './features/clinical/ReviewQueuePage.jsx';
import { PlansWorklistPage } from './features/clinical/PlansWorklistPage.jsx';
import { MenuPage } from './features/cafeteria/MenuPage.jsx';
import { NewLabelPage } from './features/cafeteria/NewLabelPage.jsx';
import { ReviewPage, ReviewsPage } from './features/cafeteria/ReviewPage.jsx';
import { EscalationsPage } from './features/cafeteria/EscalationsPage.jsx';
import { PrintPlanPage } from './features/clinical/PrintPlanPage.jsx';
import { NotificationsPage } from './features/notifications/NotificationsPage.jsx';
import { MessagesPage } from './features/messages/MessagesPage.jsx';
import { MyTrainingPage } from './features/training/MyTrainingPage.jsx';
import { CoursePage } from './features/training/CoursePage.jsx';
import { CompletionPage } from './features/training/CompletionPage.jsx';
import { TrainingAdminPage } from './features/training/TrainingAdminPage.jsx';
import { PlanQuestionsPage } from './features/plan-questions/PlanQuestionsPage.jsx';
import { IncidentsPage } from './features/incidents/IncidentsPage.jsx';
import { IncidentPage } from './features/incidents/IncidentPage.jsx';
import { EmergencyPage } from './features/incidents/EmergencyPage.jsx';
import { DrillsPage } from './features/incidents/DrillsPage.jsx';
import { PlanQuestionPage } from './features/plan-questions/PlanQuestionPage.jsx';
import { TranslationReviewPage } from './features/translations/TranslationReviewPage.jsx';
import { AnalyticsPage } from './features/analytics/AnalyticsPage.jsx';
import { TasksPage } from './features/tasks/TasksPage.jsx';
import { TaskPage } from './features/tasks/TaskPage.jsx';
import { GuidesPage } from './features/guidance/GuidesPage.jsx';
import { GuidePage } from './features/guidance/GuidePage.jsx';
import { BriefingsPage } from './features/guidance/BriefingsPage.jsx';
import { BriefingPage } from './features/guidance/BriefingPage.jsx';
import { PlanAssistantPage } from './features/guidance/PlanAssistantPage.jsx';
import { StaffQuestionPage } from './features/guidance/StaffQuestionPage.jsx';
import { FamilyDashboardPage } from './features/family/FamilyDashboardPage.jsx';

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
            <AppRoutes />
          </AuthProvider>
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  );
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/verify-email" element={<VerifyEmailPage />} />
      <Route path="/invite/:token" element={<AcceptInvitationPage />} />
      <Route element={<RequireAuth />}>
        <Route path="/" element={<HomeRedirect />} />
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
  );
}
