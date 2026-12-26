import type { ReactNode } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router";

import { Layout } from "./components/Layout";
import { FormFocus } from "./components/formFocus";
import { ToastProvider } from "./components/Toast";
import { Loading } from "./components/ui";
import { can } from "./permissions";
import { AuditLog, LoginHistory } from "./pages/Audit";
import { JobsPage } from "./pages/Jobs";
import { PrintDesignsPage } from "./pages/PrintDesigns";
import {
  ForcedPasswordChange,
  ForcedTwoStepSetup,
  ForgotPassword,
  Login,
  ResetPassword,
} from "./pages/Auth";
import { EmployeeCreate, EmployeeDetail, EmployeeList } from "./pages/Employees";
import { ApprovalDetail, ApprovalsPage } from "./pages/Approvals";
import { ApprovalWorkflowsPage } from "./pages/ApprovalWorkflows";
import { CorrectionPage, MyAttendance } from "./pages/Attendance";
import { AttendanceSettings } from "./pages/AttendanceAdmin";
import { DepartmentReport } from "./pages/DepartmentReport";
import { EmployeeReport } from "./pages/EmployeeReport";
import { ReportsHub } from "./pages/Reports";
import { AttendanceReport } from "./pages/AttendanceReport";
import { TeamAttendance } from "./pages/AttendanceTeam";
import { LeaveApplicationPage, LeaveRequest, MyLeave } from "./pages/Leave";
import { HrSettings } from "./pages/HrSettings";
import { MyHrRoute } from "./pages/MyHr";
import { LeaveSettings } from "./pages/LeaveAdmin";
import { LeaveReport } from "./pages/LeaveReport";
import { TeamLeave } from "./pages/LeaveTeam";
import { FormEditor, FormsManage } from "./pages/FormsAdmin";
import { FillForm, FormsPage, SubmissionPage, SubmissionsPage } from "./pages/Forms";
import { MyPayslips, PayslipPage } from "./pages/MyPayslips";
import { ProjectPage, ProjectReport, ProjectsPage } from "./pages/Projects";
import { MyRequisitions, RequisitionEdit, RequisitionPage } from "./pages/Requisitions";
import { RequisitionReport, TeamRequisitions } from "./pages/RequisitionsTeam";
import { RequisitionTypes } from "./pages/RequisitionTypes";
import { MyTasks, TaskPage } from "./pages/Tasks";
import { TaskReport, TeamTasks } from "./pages/TasksTeam";
import { ExpenseEdit, ExpensePage, MyExpenses } from "./pages/Expenses";
import { Payments, TeamExpenses } from "./pages/ExpensesTeam";
import { AdvancePage, MyAdvances, TeamAdvances } from "./pages/FinanceAdvances";
import { BudgetPage, BudgetsPage } from "./pages/FinanceBudgets";
import { FinanceReports } from "./pages/FinanceReports";
import { FinanceSettings } from "./pages/FinanceSettings";
import { PartiesPage, PartyPage } from "./pages/SalesParties";
import { DocumentEditor } from "./pages/SalesEditor";
import { InvoicePage, InvoicesPage } from "./pages/SalesInvoices";
import { QuotationPage, QuotationsPage } from "./pages/SalesQuotations";
import { SalesReports } from "./pages/SalesReports";
import { SalesSettingsPage } from "./pages/SalesSettings";
import { AnnouncementEditor, AnnouncementPage, AnnouncementsPage } from "./pages/Announcements";
import { CalendarPage, EventEditor, EventPage } from "./pages/Calendar";
import { DocumentPage, DocumentsPage } from "./pages/Documents";
import { MessagesPage, ReportedMessagesPage } from "./pages/Messages";
import { PayrollHome } from "./pages/PayrollHome";
import { PayrollImports } from "./pages/PayrollImports";
import { PayrollInputs } from "./pages/PayrollInputs";
import { PayrollSalaryChanges } from "./pages/PayrollSalaryChanges";
import { PayrollReports } from "./pages/PayrollReports";
import { PayrollRunPage, PayrollRuns } from "./pages/PayrollRuns";
import {
  MySettlementPage,
  PayrollSettlementPage,
  PayrollSettlements,
} from "./pages/PayrollSettlements";
import { PayrollSettings } from "./pages/PayrollSettings";
import { ModulesPage } from "./pages/Modules";
import { NotificationsPage } from "./pages/Notifications";
import { OrganizationPage } from "./pages/Organization";
import { RoleEditor, RoleList } from "./pages/Roles";
import { Home } from "./pages/Home";
import { OrgChart } from "./pages/OrgChart";
import { Account, Forbidden, Interrupted, NotFound } from "./pages/Status";
import { BranchesPage, DepartmentsPage } from "./pages/Structure";
import { BranchCreate, DepartmentCreate } from "./pages/StructureCreate";
import { BranchPage, DepartmentPage } from "./pages/StructurePages";
import { UserCreate, UserDetail, UserList } from "./pages/Users";
import { OpeningPage } from "./pages/RecruitOpening";
import { OpeningsList, PositionRequests } from "./pages/RecruitOpenings";
import { CandidatePage } from "./pages/RecruitCandidate";
import {
  CandidatesList,
  InterviewPage,
  MyInterviews,
  RecruitmentAddon,
  RecruitmentSettings,
} from "./pages/RecruitMine";
import { MyReviews, TeamReviews } from "./pages/PerformanceLists";
import { ReviewPage } from "./pages/PerformanceReview";
import { CycleDetail, CycleForm, CyclesList } from "./pages/PerformanceCycles";
import { MyTraining } from "./pages/TrainingMine";
import { TeamTraining } from "./pages/TrainingTeam";
import { TrainingAdmin } from "./pages/TrainingAdmin";
import { CourseForm, CoursePage, SessionForm } from "./pages/TrainingCourse";
import { SessionPage } from "./pages/TrainingSession";
import { TrainingReport } from "./pages/TrainingReport";
import { useSession } from "./session";

/** Route guard for visibility only; the server enforces every request. */
function Guard({ permission, children }: { permission: string; children: ReactNode }) {
  const { me } = useSession();
  return can(me, permission) ? children : <Forbidden />;
}

function AppRoutes() {
  const { me, loading, interruption } = useSession();
  const { pathname } = useLocation();
  if (interruption) return <Interrupted kind={interruption} />;
  // The reset pages work without a session (the emailed link is opened signed out).
  if (pathname === "/reset-password") return <ResetPassword />;
  if (pathname === "/forgot-password" && !me) return <ForgotPassword />;
  if (loading)
    return (
      <main id="main" className="boot">
        <Loading />
      </main>
    );
  if (!me) return <Login />;
  if (me.user.must_change_password) return <ForcedPasswordChange />;
  if (me.two_step.setup_required) return <ForcedTwoStepSetup />;
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Home />} />
        <Route path="account" element={<Account />} />
        <Route path="notifications" element={<NotificationsPage />} />
        <Route path="approvals" element={<ApprovalsPage />} />
        <Route path="approvals/:id" element={<ApprovalDetail />} />
        <Route
          path="settings/approvals"
          element={
            <Guard permission="approvals.workflow.manage">
              <ApprovalWorkflowsPage />
            </Guard>
          }
        />
        <Route path="reports" element={<ReportsHub />} />
        <Route path="reports/employees" element={<EmployeeReport />} />
        <Route path="reports/departments" element={<DepartmentReport />} />
        <Route path="attendance" element={<MyAttendance />} />
        <Route path="attendance/team" element={<TeamAttendance />} />
        <Route path="attendance/report" element={<AttendanceReport />} />
        <Route path="attendance/settings" element={<AttendanceSettings />} />
        <Route path="attendance/corrections/:id" element={<CorrectionPage />} />
        <Route path="payroll" element={<PayrollHome />} />
        <Route path="payroll/inputs" element={<PayrollInputs />} />
        <Route path="payroll/imports" element={<PayrollImports />} />
        <Route path="payroll/salary-changes" element={<PayrollSalaryChanges />} />
        <Route path="payroll/runs" element={<PayrollRuns />} />
        <Route path="payroll/runs/:id" element={<PayrollRunPage />} />
        <Route path="payroll/settlements" element={<PayrollSettlements />} />
        <Route path="payroll/settlements/:id" element={<PayrollSettlementPage />} />
        <Route path="payroll/my-settlement" element={<MySettlementPage />} />
        <Route path="payroll/settlements" element={<PayrollSettlements />} />
        <Route path="payroll/settlements/:id" element={<PayrollSettlementPage />} />
        <Route path="payroll/my-settlement" element={<MySettlementPage />} />
        <Route path="payroll/reports" element={<PayrollReports />} />
        <Route path="payroll/settings" element={<PayrollSettings />} />
        <Route path="payroll/payslips" element={<MyPayslips />} />
        <Route path="payroll/payslips/:id" element={<PayslipPage />} />
        <Route path="requisitions" element={<MyRequisitions />} />
        <Route path="requisitions/new" element={<RequisitionEdit />} />
        <Route path="requisitions/team" element={<TeamRequisitions />} />
        <Route path="requisitions/report" element={<RequisitionReport />} />
        <Route path="requisitions/settings" element={<RequisitionTypes />} />
        <Route path="requisitions/:id" element={<RequisitionPage />} />
        <Route path="requisitions/:id/edit" element={<RequisitionEdit />} />
        <Route path="performance" element={<MyReviews />} />
        <Route path="performance/team" element={<TeamReviews />} />
        <Route path="performance/reviews/:id" element={<ReviewPage />} />
        <Route
          path="performance/cycles"
          element={
            <Guard permission="performance.cycle.manage">
              <CyclesList />
            </Guard>
          }
        />
        <Route
          path="performance/cycles/new"
          element={
            <Guard permission="performance.cycle.manage">
              <CycleForm />
            </Guard>
          }
        />
        <Route
          path="performance/cycles/:id"
          element={
            <Guard permission="performance.cycle.manage">
              <CycleDetail />
            </Guard>
          }
        />
        <Route
          path="performance/cycles/:id/edit"
          element={
            <Guard permission="performance.cycle.manage">
              <CycleForm />
            </Guard>
          }
        />
        <Route path="training" element={<MyTraining />} />
        <Route path="training/team" element={<TeamTraining />} />
        <Route path="training/admin" element={<TrainingAdmin />} />
        <Route path="training/report" element={<TrainingReport />} />
        <Route path="training/courses/new" element={<CourseForm />} />
        <Route path="training/courses/:id" element={<CoursePage />} />
        <Route path="training/courses/:id/edit" element={<CourseForm />} />
        <Route path="training/courses/:courseId/sessions/new" element={<SessionForm />} />
        <Route path="training/sessions/:id" element={<SessionPage />} />
        <Route path="training/sessions/:id/edit" element={<SessionForm />} />
        <Route
          path="training/certificates"
          element={<Navigate to="/training?tab=certificates" replace />}
        />
        <Route
          path="training/requests/:id"
          element={<Navigate to="/training?tab=requests" replace />}
        />
        <Route path="recruitment/positions" element={<PositionRequests />} />
        <Route
          path="recruitment/openings"
          element={
            <Guard permission="recruitment.hiring.manage">
              <OpeningsList />
            </Guard>
          }
        />
        <Route
          path="recruitment/openings/:id"
          element={
            <Guard permission="recruitment.hiring.manage">
              <OpeningPage />
            </Guard>
          }
        />
        <Route path="recruitment/candidates" element={<CandidatesList />} />
        <Route path="recruitment/candidates/:id" element={<CandidatePage />} />
        <Route path="recruitment/interviews" element={<MyInterviews />} />
        <Route path="recruitment/interviews/:id" element={<InterviewPage />} />
        <Route
          path="recruitment/addon"
          element={
            <Guard permission="recruitment.addon.manage">
              <RecruitmentAddon />
            </Guard>
          }
        />
        <Route
          path="recruitment/settings"
          element={
            <Guard permission="recruitment.hiring.manage">
              <RecruitmentSettings />
            </Guard>
          }
        />
        <Route path="tasks" element={<MyTasks />} />
        <Route path="tasks/team" element={<TeamTasks />} />
        <Route path="tasks/report" element={<TaskReport />} />
        <Route path="tasks/:id" element={<TaskPage />} />
        <Route path="projects" element={<ProjectsPage />} />
        <Route path="projects/report" element={<ProjectReport />} />
        <Route path="projects/:id" element={<ProjectPage />} />
        <Route path="forms" element={<FormsPage />} />
        <Route path="forms/submissions" element={<SubmissionsPage />} />
        <Route path="forms/submissions/:id" element={<SubmissionPage own={false} />} />
        <Route path="forms/my/:id" element={<SubmissionPage own />} />
        <Route path="forms/manage" element={<FormsManage />} />
        <Route path="forms/manage/new" element={<FormEditor />} />
        <Route path="forms/manage/:id" element={<FormEditor />} />
        <Route path="forms/:id/fill" element={<FillForm />} />
        <Route path="finance/expenses" element={<MyExpenses />} />
        <Route path="finance/expenses/new" element={<ExpenseEdit />} />
        <Route path="finance/expenses/team" element={<TeamExpenses />} />
        <Route path="finance/expenses/:id" element={<ExpensePage />} />
        <Route path="finance/expenses/:id/edit" element={<ExpenseEdit />} />
        <Route path="finance/reimbursements" element={<Payments />} />
        <Route path="finance/advances" element={<MyAdvances />} />
        <Route path="finance/advances/team" element={<TeamAdvances />} />
        <Route path="finance/advances/:id" element={<AdvancePage />} />
        <Route path="finance/budgets" element={<BudgetsPage />} />
        <Route path="finance/budgets/:id" element={<BudgetPage />} />
        <Route path="finance/reports" element={<FinanceReports />} />
        <Route path="finance/settings" element={<FinanceSettings />} />
        <Route path="sales/customers" element={<PartiesPage />} />
        <Route path="sales/customers/:id" element={<PartyPage />} />
        <Route path="sales/quotations" element={<QuotationsPage />} />
        <Route path="sales/quotations/new" element={<DocumentEditor kind="quotation" />} />
        <Route path="sales/quotations/:id" element={<QuotationPage />} />
        <Route path="sales/quotations/:id/edit" element={<DocumentEditor kind="quotation" />} />
        <Route path="sales/invoices" element={<InvoicesPage />} />
        <Route path="sales/invoices/new" element={<DocumentEditor kind="invoice" />} />
        <Route path="sales/invoices/:id" element={<InvoicePage />} />
        <Route path="sales/invoices/:id/edit" element={<DocumentEditor kind="invoice" />} />
        <Route path="sales/reports" element={<SalesReports />} />
        <Route path="sales/settings" element={<SalesSettingsPage />} />
        <Route path="announcements" element={<AnnouncementsPage />} />
        <Route path="announcements/new" element={<AnnouncementEditor />} />
        <Route path="announcements/:id" element={<AnnouncementPage />} />
        <Route path="announcements/:id/edit" element={<AnnouncementEditor />} />
        <Route path="messaging" element={<MessagesPage />} />
        <Route path="messaging/reports" element={<ReportedMessagesPage />} />
        <Route path="messaging/:id" element={<MessagesPage />} />
        <Route path="documents" element={<DocumentsPage />} />
        <Route path="documents/folders/:id" element={<DocumentsPage />} />
        <Route path="documents/documents/:id" element={<DocumentPage />} />
        <Route path="calendar" element={<CalendarPage />} />
        <Route path="calendar/events/new" element={<EventEditor />} />
        <Route path="calendar/events/:id" element={<EventPage />} />
        <Route path="calendar/events/:id/edit" element={<EventEditor />} />
        <Route path="my-hr" element={<MyHrRoute />} />
        <Route path="settings/hr" element={<HrSettings />} />
        <Route path="leave" element={<MyLeave />} />
        <Route path="leave/request" element={<LeaveRequest />} />
        <Route path="leave/team" element={<TeamLeave />} />
        <Route path="leave/report" element={<LeaveReport />} />
        <Route path="leave/settings" element={<LeaveSettings />} />
        <Route path="leave/applications/:id" element={<LeaveApplicationPage />} />
        <Route
          path="organization"
          element={
            <Guard permission="organization.profile.view">
              <OrganizationPage />
            </Guard>
          }
        />
        <Route path="departments" element={<DepartmentsPage />} />
        <Route
          path="departments/new"
          element={
            <Guard permission="organization.department.manage">
              <DepartmentCreate />
            </Guard>
          }
        />
        <Route path="departments/:id" element={<DepartmentPage />} />
        <Route path="branches" element={<BranchesPage />} />
        <Route
          path="branches/new"
          element={
            <Guard permission="organization.branch.manage">
              <BranchCreate />
            </Guard>
          }
        />
        <Route path="branches/:id" element={<BranchPage />} />
        <Route
          path="org-chart"
          element={
            <Guard permission="people.employee.view">
              <OrgChart />
            </Guard>
          }
        />
        <Route
          path="employees"
          element={
            <Guard permission="people.employee.view">
              <EmployeeList />
            </Guard>
          }
        />
        <Route
          path="employees/new"
          element={
            <Guard permission="people.employee.create">
              <EmployeeCreate />
            </Guard>
          }
        />
        <Route
          path="employees/:id"
          element={
            <Guard permission="people.employee.view">
              <EmployeeDetail />
            </Guard>
          }
        />
        <Route
          path="users"
          element={
            <Guard permission="accounts.user.view">
              <UserList />
            </Guard>
          }
        />
        <Route
          path="users/new"
          element={
            <Guard permission="accounts.user.create">
              <UserCreate />
            </Guard>
          }
        />
        <Route
          path="users/:id"
          element={
            <Guard permission="accounts.user.view">
              <UserDetail />
            </Guard>
          }
        />
        <Route
          path="roles"
          element={
            <Guard permission="accounts.role.view">
              <RoleList />
            </Guard>
          }
        />
        <Route
          path="roles/new"
          element={
            <Guard permission="accounts.role.manage">
              <RoleEditor />
            </Guard>
          }
        />
        <Route
          path="roles/:id"
          element={
            <Guard permission="accounts.role.view">
              <RoleEditor />
            </Guard>
          }
        />
        <Route
          path="modules"
          element={
            <Guard permission="modules.config.manage">
              <ModulesPage />
            </Guard>
          }
        />
        <Route
          path="audit"
          element={
            <Guard permission="audit.log.view">
              <AuditLog />
            </Guard>
          }
        />
        <Route
          path="settings/print"
          element={
            <Guard permission="printing.design.manage">
              <PrintDesignsPage />
            </Guard>
          }
        />
        <Route
          path="settings/jobs"
          element={
            <Guard permission="jobs.failed.view">
              <JobsPage />
            </Guard>
          }
        />
        <Route
          path="login-history"
          element={
            <Guard permission="audit.login_history.view">
              <LoginHistory />
            </Guard>
          }
        />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}

export function App() {
  return (
    <ToastProvider>
      <FormFocus />
      <AppRoutes />
    </ToastProvider>
  );
}
