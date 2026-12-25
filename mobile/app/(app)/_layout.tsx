import { Stack } from "expo-router";

import { AttendanceSync } from "../../src/attendance/sync";
import { CommSummaryProvider } from "../../src/comm/Summary";
import { UnreadProvider } from "../../src/notifications/Unread";
import { PushRegistration } from "../../src/push/PushRegistration";
import { t } from "../../src/strings";
import { fonts, useTheme } from "../../src/theme";

/** Signed-in stack: the tabs, with detail screens pushed above them (system back arrow). */
export default function SignedInLayout() {
  const theme = useTheme();
  return (
    <UnreadProvider>
      <CommSummaryProvider>
        <AttendanceSync />
        <PushRegistration />
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: theme.surface },
            headerTintColor: theme.text,
            headerTitleStyle: { fontFamily: fonts.semibold, fontSize: 17, color: theme.text },
            headerShadowVisible: false,
            contentStyle: { backgroundColor: theme.canvas },
          }}
        >
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="employee/[id]" options={{ title: t("employeeTitle") }} />
          <Stack.Screen name="employee/new" options={{ title: t("newEmployee") }} />
          <Stack.Screen name="employee/edit" options={{ title: t("editEmployee") }} />
          <Stack.Screen name="department/new" options={{ title: t("newDepartment") }} />
          <Stack.Screen name="department/edit" options={{ title: t("editDepartment") }} />
          <Stack.Screen name="branch/new" options={{ title: t("newBranch") }} />
          <Stack.Screen name="branch/edit" options={{ title: t("editBranch") }} />
          <Stack.Screen name="org-chart" options={{ title: t("orgChartTitle") }} />
          <Stack.Screen name="department/[id]" options={{ title: t("departmentTitle") }} />
          <Stack.Screen name="branch/[id]" options={{ title: t("branchTitle") }} />
          <Stack.Screen name="admin/organization" options={{ title: t("adminOrganization") }} />
          <Stack.Screen name="admin/users" options={{ title: t("adminUsers") }} />
          <Stack.Screen name="admin/user/new" options={{ title: t("newUser") }} />
          <Stack.Screen name="admin/user/[id]" options={{ title: t("accountLabel") }} />
          <Stack.Screen name="admin/roles" options={{ title: t("adminAccessLevels") }} />
          <Stack.Screen name="admin/role/new" options={{ title: t("newRole") }} />
          <Stack.Screen name="admin/role/[id]" options={{ title: t("adminAccessLevels") }} />
          <Stack.Screen name="admin/modules" options={{ title: t("adminModules") }} />
          <Stack.Screen name="admin/audit" options={{ title: t("adminAudit") }} />
          <Stack.Screen name="admin/logins" options={{ title: t("adminLogins") }} />
          <Stack.Screen name="password" options={{ title: t("changePassword") }} />
          <Stack.Screen name="two-step" options={{ title: t("tsTitle") }} />
          <Stack.Screen name="notifications" options={{ title: t("notifications") }} />
          <Stack.Screen name="approvals" options={{ title: t("approvals") }} />
          <Stack.Screen name="approval/[id]" options={{ title: t("approvalDetail") }} />
          <Stack.Screen name="admin/workflows" options={{ title: t("adminWorkflows") }} />
          <Stack.Screen name="admin/workflow/[key]" options={{ title: t("workflowTitle") }} />
          <Stack.Screen name="leave/index" options={{ title: t("leave") }} />
          <Stack.Screen name="leave/request" options={{ title: t("leaveRequestTitle") }} />
          <Stack.Screen name="leave/application/[id]" options={{ title: t("leaveApplication") }} />
          <Stack.Screen name="leave/types" options={{ title: t("adminLeaveTypes") }} />
          <Stack.Screen name="leave/type/new" options={{ title: t("leaveTypeNew") }} />
          <Stack.Screen name="leave/type/[id]" options={{ title: t("leaveTypeEdit") }} />
          <Stack.Screen name="leave/holidays" options={{ title: t("adminHolidays") }} />
          <Stack.Screen name="leave/report" options={{ title: t("leaveReportTitle") }} />
          <Stack.Screen name="attendance/index" options={{ title: t("attendanceMine") }} />
          <Stack.Screen name="attendance/team" options={{ title: t("attendanceTeam") }} />
          <Stack.Screen
            name="attendance/correction/new"
            options={{ title: t("attCorrectionNew") }}
          />
          <Stack.Screen
            name="attendance/correction/[id]"
            options={{ title: t("attCorrectionTitle") }}
          />
          <Stack.Screen name="attendance/explain" options={{ title: t("attExplainScreen") }} />
          <Stack.Screen name="attendance/shifts" options={{ title: t("attShifts") }} />
          <Stack.Screen name="attendance/shift/new" options={{ title: t("attShiftNew") }} />
          <Stack.Screen name="attendance/shift/[id]" options={{ title: t("attShiftEdit") }} />
          <Stack.Screen name="attendance/settings" options={{ title: t("attSettings") }} />
          <Stack.Screen name="attendance/geofences" options={{ title: t("attGeofences") }} />
          <Stack.Screen name="attendance/report" options={{ title: t("attReport") }} />
          <Stack.Screen name="hr/me" options={{ title: t("hrMyRecord") }} />
          <Stack.Screen name="hr/expiring" options={{ title: t("hrExpiringTitle") }} />
          <Stack.Screen name="hr/fields" options={{ title: t("adminHrFields") }} />
          <Stack.Screen name="hr/field/new" options={{ title: t("hrAddField") }} />
          <Stack.Screen name="hr/field/[id]" options={{ title: t("hrEditField") }} />
          <Stack.Screen name="hr/document-types" options={{ title: t("adminHrDocumentTypes") }} />
          <Stack.Screen name="hr/templates" options={{ title: t("adminHrTemplates") }} />
          <Stack.Screen name="hr/template/new" options={{ title: t("hrAddTemplate") }} />
          <Stack.Screen name="hr/template/[id]" options={{ title: t("hrEditTemplate") }} />
          <Stack.Screen name="payroll/payslips" options={{ title: t("payMyPayslips") }} />
          <Stack.Screen name="payroll/payslip/[id]" options={{ title: t("payPayslipsTitle") }} />
          <Stack.Screen name="payroll/runs" options={{ title: t("payRunsTitle") }} />
          <Stack.Screen name="payroll/run/[id]" options={{ title: t("payRunTitle") }} />
          <Stack.Screen name="payroll/line" options={{ title: t("payLineTitle") }} />
          <Stack.Screen name="payroll/inputs" options={{ title: t("payInputsTitle") }} />
          <Stack.Screen name="payroll/components" options={{ title: t("payComponentsTitle") }} />
          <Stack.Screen name="payroll/component/new" options={{ title: t("payComponentNew") }} />
          <Stack.Screen name="payroll/component/[id]" options={{ title: t("payComponentEdit") }} />
          <Stack.Screen name="payroll/overtime" options={{ title: t("payOvertimeTitle") }} />
          <Stack.Screen
            name="payroll/attendance-effects"
            options={{ title: t("payAttendanceEffects") }}
          />
          <Stack.Screen name="payroll/statutory" options={{ title: t("payStatutoryTitle") }} />
          <Stack.Screen name="payroll/structures" options={{ title: t("payStructuresTitle") }} />
          <Stack.Screen name="payroll/structure/new" options={{ title: t("payStructureNew") }} />
          <Stack.Screen name="payroll/structure/[id]" options={{ title: t("payStructureEdit") }} />
          <Stack.Screen name="payroll/imports" options={{ title: t("payImportsTitle") }} />
          <Stack.Screen name="payroll/salary-changes" options={{ title: t("payScTitle") }} />
          <Stack.Screen name="payroll/settlements" options={{ title: t("stlTitle") }} />
          <Stack.Screen name="payroll/settlement/[id]" options={{ title: t("stlDetail") }} />
          <Stack.Screen name="payroll/my-settlement" options={{ title: t("stlOwnTitle") }} />
          <Stack.Screen name="reports/index" options={{ title: t("rptMenuTitle") }} />
          <Stack.Screen name="reports/employees" options={{ title: t("rptEmployees") }} />
          <Stack.Screen name="reports/departments" options={{ title: t("rptDepartments") }} />
          <Stack.Screen name="requisitions/index" options={{ title: t("reqMine") }} />
          <Stack.Screen name="requisitions/new" options={{ title: t("reqNew") }} />
          <Stack.Screen name="requisitions/edit" options={{ title: t("reqEditDraft") }} />
          <Stack.Screen name="requisitions/team" options={{ title: t("reqTeam") }} />
          <Stack.Screen name="requisitions/report" options={{ title: t("reqReport") }} />
          <Stack.Screen name="requisition/[id]" options={{ title: t("reqMine") }} />
          <Stack.Screen name="admin/requisition-types" options={{ title: t("reqTypes") }} />
          <Stack.Screen name="admin/requisition-type/[id]" options={{ title: t("reqTypeEdit") }} />
          <Stack.Screen name="tasks/index" options={{ title: t("tskMine") }} />
          <Stack.Screen name="tasks/team" options={{ title: t("tskTeam") }} />
          <Stack.Screen name="tasks/report" options={{ title: t("tskReport") }} />
          <Stack.Screen name="task/[id]" options={{ title: t("tskMine") }} />
          <Stack.Screen name="finance/expenses/index" options={{ title: t("finMenuMyClaims") }} />
          <Stack.Screen name="finance/expenses/new" options={{ title: t("finNewClaim") }} />
          <Stack.Screen name="finance/expenses/edit" options={{ title: t("finEditDraft") }} />
          <Stack.Screen name="finance/expenses/team" options={{ title: t("finMenuTeamClaims") }} />
          <Stack.Screen name="finance/expense/[id]" options={{ title: t("finClaimScreen") }} />
          <Stack.Screen name="finance/payable" options={{ title: t("finMenuPayable") }} />
          <Stack.Screen name="finance/advances/index" options={{ title: t("finMenuMyAdvances") }} />
          <Stack.Screen name="finance/advances/new" options={{ title: t("finNewAdvance") }} />
          <Stack.Screen
            name="finance/advances/team"
            options={{ title: t("finMenuTeamAdvances") }}
          />
          <Stack.Screen name="finance/advance/[id]" options={{ title: t("finAdvanceScreen") }} />
          <Stack.Screen name="finance/budgets/index" options={{ title: t("finMenuBudgets") }} />
          <Stack.Screen name="finance/budgets/new" options={{ title: t("finNewBudget") }} />
          <Stack.Screen name="finance/budget/[id]" options={{ title: t("finBudgetScreen") }} />
          <Stack.Screen name="finance/categories" options={{ title: t("finMenuCategories") }} />
          <Stack.Screen name="finance/reports" options={{ title: t("finMenuReports") }} />
          <Stack.Screen name="sales/customers/index" options={{ title: t("salPartiesTitle") }} />
          <Stack.Screen name="sales/customers/new" options={{ title: t("salNewPartyTitle") }} />
          <Stack.Screen name="sales/customers/edit" options={{ title: t("salEditPartyTitle") }} />
          <Stack.Screen name="sales/customer/[id]" options={{ title: t("salPartyScreen") }} />
          <Stack.Screen
            name="sales/quotations/index"
            options={{ title: t("salQuotationsTitle") }}
          />
          <Stack.Screen
            name="sales/quotations/new"
            options={{ title: t("salNewQuotationTitle") }}
          />
          <Stack.Screen
            name="sales/quotations/edit"
            options={{ title: t("salEditQuotationTitle") }}
          />
          <Stack.Screen name="sales/quotation/[id]" options={{ title: t("salQuotationScreen") }} />
          <Stack.Screen name="sales/invoices/index" options={{ title: t("salInvoicesTitle") }} />
          <Stack.Screen name="sales/invoices/new" options={{ title: t("salNewInvoiceTitle") }} />
          <Stack.Screen name="sales/invoices/edit" options={{ title: t("salEditInvoiceTitle") }} />
          <Stack.Screen name="sales/invoice/[id]" options={{ title: t("salInvoiceScreen") }} />
          <Stack.Screen name="sales/reports" options={{ title: t("salReportsTitle") }} />
          <Stack.Screen name="sales/settings" options={{ title: t("salSettingsTitle") }} />
          <Stack.Screen name="projects/index" options={{ title: t("prjTitle") }} />
          <Stack.Screen name="projects/new" options={{ title: t("prjNew") }} />
          <Stack.Screen name="projects/report" options={{ title: t("prjReport") }} />
          <Stack.Screen name="project/[id]" options={{ title: t("prjTitle") }} />
          <Stack.Screen name="forms/index" options={{ title: t("frmTitle") }} />
          <Stack.Screen name="forms/fill/[id]" options={{ title: t("frmTitle") }} />
          <Stack.Screen name="forms/my/[id]" options={{ title: t("frmTitle") }} />
          <Stack.Screen name="forms/submissions" options={{ title: t("frmSubmissions") }} />
          <Stack.Screen name="forms/submission/[id]" options={{ title: t("frmSubmissions") }} />
          <Stack.Screen name="admin/forms" options={{ title: t("frmManage") }} />
          <Stack.Screen name="admin/form/[id]" options={{ title: t("frmManage") }} />
          <Stack.Screen name="announcements/index" options={{ title: t("cmAnnouncements") }} />
          <Stack.Screen name="announcements/new" options={{ title: t("cmNewAnnouncement") }} />
          <Stack.Screen name="announcements/edit" options={{ title: t("cmEditAnnouncement") }} />
          <Stack.Screen name="announcement/[id]" options={{ title: t("cmAnnouncementScreen") }} />
          <Stack.Screen name="messages/index" options={{ title: t("cmMessages") }} />
          <Stack.Screen name="messages/[id]" options={{ title: t("cmConversationScreen") }} />
          <Stack.Screen name="messages/new" options={{ title: t("cmNewChatScreen") }} />
          <Stack.Screen name="messages/reports" options={{ title: t("cmReportedMessages") }} />
          <Stack.Screen name="documents/index" options={{ title: t("cmDocuments") }} />
          <Stack.Screen name="documents/folder/[id]" options={{ title: t("cmFolderScreen") }} />
          <Stack.Screen name="documents/document/[id]" options={{ title: t("cmDocumentScreen") }} />
          <Stack.Screen name="calendar/index" options={{ title: t("cmCalendar") }} />
          <Stack.Screen name="calendar/event/[id]" options={{ title: t("cmEventScreen") }} />
          <Stack.Screen name="calendar/events/new" options={{ title: t("cmNewEvent") }} />
          <Stack.Screen name="calendar/events/edit" options={{ title: t("cmEditEvent") }} />
        </Stack>
      </CommSummaryProvider>
    </UnreadProvider>
  );
}
