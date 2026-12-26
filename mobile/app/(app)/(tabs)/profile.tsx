import {
  ArrowLeftRight,
  Banknote,
  Blocks,
  Building2,
  CalendarClock,
  CalendarDays,
  CalendarOff,
  Clock,
  ClipboardCheck,
  ClipboardList,
  FileClock,
  FileSpreadsheet,
  Calculator,
  BookOpen,
  GraduationCap,
  Pencil,
  Receipt,
  FileText,
  LayoutList,
  UserRound,
  FileBarChart,
  GitBranch,
  HandCoins,
  PiggyBank,
  Tag,
  Tags,
  History,
  IdCard,
  Cog,
  Briefcase,
  Info,
  KeyRound,
  Layers,
  LogOut,
  Mail,
  ScrollText,
  Server,
  ServerCog,
  ShieldCheck,
  Smartphone,
  SlidersHorizontal,
  UserCog,
  Users,
  Wallet,
} from "lucide-react-native";
import { router } from "expo-router";
import { StyleSheet, View } from "react-native";

import { adminAreas, hasAdminAreas, reachesOthers } from "../../../src/admin/permissions";
import {
  approvalsOn,
  attendanceAccess,
  canManageWorkflows,
  leaveAccess,
} from "../../../src/features";
import { CommunicationSection } from "../../../src/comm/MenuSection";
import { financeAccess } from "../../../src/finance/access";
import { salesAccess } from "../../../src/sales/access";
import { hrAccess } from "../../../src/hr/access";
import { reportCodes } from "../../../src/overview/model";
import { mayOpenReportsHub } from "../../../src/reports/model";
import { payrollAccess } from "../../../src/payroll/access";
import { performanceAccess } from "../../../src/performance/access";
import { recruitmentAccess } from "../../../src/recruitment/access";
import { trainingAccess } from "../../../src/training/access";
import { workAccess } from "../../../src/work/access";
import { fullNameOf } from "../../../src/format";
import { accessFor } from "../../../src/navigation";
import { TabActions } from "../../../src/comm/TopShortcuts";
import {
  narrowAttendance,
  narrowFinance,
  narrowHr,
  narrowLeave,
  narrowPayroll,
  narrowRecruitment,
  narrowSales,
  narrowWork,
  shortMenu,
} from "../../../src/menuByNeed";
import { PushSettings } from "../../../src/push/PushSettings";
import { useSession, useSessionManager } from "../../../src/SessionContext";
import { t } from "../../../src/strings";
import { space } from "../../../src/theme";
import { APP_VERSION } from "../../../src/version";
import {
  Avatar,
  Button,
  Chip,
  ListGroup,
  ListRow,
  Screen,
  SectionCard,
  Txt,
} from "../../../src/ui";

/** Me: the signed-in account, security actions and the connected server. */
export default function Profile() {
  const manager = useSessionManager();
  const { me, serverUrl, info } = useSession();
  const access = accessFor(me);
  const short = shortMenu(me);
  const areas = adminAreas(me);
  const leave = narrowLeave(leaveAccess(me), me);
  const approvals = approvalsOn(me);
  const hr = narrowHr(hrAccess(me), me);
  const attendance = narrowAttendance(attendanceAccess(me), me);
  const payroll = narrowPayroll(payrollAccess(me), me);
  const recruitment = narrowRecruitment(recruitmentAccess(me), me);
  const performance = performanceAccess(me);
  const training = trainingAccess(me);
  const work = narrowWork(workAccess(me), me);
  const finance = narrowFinance(financeAccess(me), me);
  const sales = narrowSales(salesAccess(me), me);
  const reports = mayOpenReportsHub(me) && (!short || reachesOthers(me, ...reportCodes(me)));
  const workflows = !short && canManageWorkflows(me);
  const name = fullNameOf(me);
  const employee = me?.employee;
  return (
    <Screen title={t("me")} trailing={<TabActions />} testID="me">
      <SectionCard>
        <View style={styles.header}>
          <Avatar name={name} id={employee?.id ?? me?.user.id ?? ""} size={56} />
          <View style={styles.flex}>
            <Txt variant="sectionTitle" numberOfLines={2}>
              {name}
            </Txt>
            <Txt variant="secondary" tone="secondary" numberOfLines={1}>
              {employee?.job_title || me?.user.email}
            </Txt>
          </View>
        </View>
        {me?.roles.length ? (
          <View style={styles.roles} testID="roles">
            {me.roles.map((role) => (
              <Chip key={role.id} label={role.name} />
            ))}
          </View>
        ) : null}
      </SectionCard>

      <SectionCard title={t("account")} padded={false}>
        <ListGroup>
          <ListRow icon={Mail} title={t("email")} value={me?.user.email} />
          <ListRow
            icon={IdCard}
            title={t("linkedEmployee")}
            value={employee ? `${employee.full_name} (${employee.employee_code})` : t("none")}
            onPress={
              employee && access.directory
                ? () => router.push({ pathname: "/employee/[id]", params: { id: employee.id } })
                : undefined
            }
          />
          <ListRow icon={Building2} title={t("organization")} value={me?.organization?.name} />
        </ListGroup>
      </SectionCard>

      {reports ? (
        <SectionCard title={t("rptMenuTitle")} padded={false} testID="section-reports">
          <ListGroup>
            <ListRow
              icon={FileBarChart}
              title={t("rptMenuTitle")}
              subtitle={t("rptMenuHint")}
              onPress={() => router.push("/reports")}
              testID="open-reports"
            />
          </ListGroup>
        </SectionCard>
      ) : null}

      <CommunicationSection />

      {hr.self || hr.selfTasks || hr.viewDocuments ? (
        <SectionCard title={t("hrSection")} padded={false} testID="section-hr">
          <ListGroup>
            {hr.self ? (
              <ListRow
                icon={UserRound}
                title={t("hrMyRecord")}
                subtitle={t("hrMyRecordHint")}
                onPress={() => router.push("/hr/me")}
                testID="open-my-hr"
              />
            ) : null}
            {hr.viewDocuments ? (
              <ListRow
                icon={FileClock}
                title={t("hrExpiringRow")}
                subtitle={t("hrExpiringHint")}
                onPress={() => router.push("/hr/expiring")}
                testID="open-expiring-documents"
              />
            ) : null}
            {hr.selfTasks ? (
              <ListRow
                icon={ClipboardList}
                title={t("hrMyTasks")}
                subtitle={t("hrMyTasksHint")}
                onPress={() => router.push({ pathname: "/hr/me", params: { tab: "tasks" } })}
                testID="open-my-tasks"
              />
            ) : null}
          </ListGroup>
        </SectionCard>
      ) : null}

      {leave.any || leave.manageTypes || leave.report || approvals ? (
        <SectionCard title={t("leaveAndApprovals")} padded={false} testID="section-leave">
          <ListGroup>
            {leave.any ? (
              <ListRow
                icon={CalendarDays}
                title={t("leave")}
                subtitle={t("leaveHint")}
                onPress={() => router.push("/leave")}
                testID="open-leave"
              />
            ) : null}
            {approvals ? (
              <ListRow
                icon={ClipboardCheck}
                title={t("approvals")}
                subtitle={t("approvalsHint")}
                onPress={() => router.push("/approvals")}
                testID="open-approvals"
              />
            ) : null}
            {leave.manageTypes ? (
              <ListRow
                icon={Tags}
                title={t("adminLeaveTypes")}
                onPress={() => router.push("/leave/types")}
                testID="admin-leave-types"
              />
            ) : null}
            {leave.manageTypes ? (
              <ListRow
                icon={CalendarOff}
                title={t("adminHolidays")}
                onPress={() => router.push("/leave/holidays")}
                testID="admin-holidays"
              />
            ) : null}
            {leave.report ? (
              <ListRow
                icon={FileBarChart}
                title={t("adminLeaveReport")}
                onPress={() => router.push("/leave/report")}
                testID="admin-leave-report"
              />
            ) : null}
          </ListGroup>
        </SectionCard>
      ) : null}

      {attendance.any ? (
        <SectionCard title={t("attendanceSection")} padded={false} testID="section-attendance">
          <ListGroup>
            {attendance.mine ? (
              <ListRow
                icon={Clock}
                title={t("attendanceMine")}
                subtitle={t("attendanceHint")}
                onPress={() => router.push("/attendance")}
                testID="open-attendance"
              />
            ) : null}
            {attendance.team || attendance.teamCorrections ? (
              <ListRow
                icon={Users}
                title={t("attendanceTeam")}
                subtitle={t("attendanceTeamHint")}
                onPress={() => router.push("/attendance/team")}
                testID="open-attendance-team"
              />
            ) : null}
            {attendance.shifts ? (
              <ListRow
                icon={CalendarClock}
                title={t("attShifts")}
                subtitle={t("attShiftsHint")}
                onPress={() => router.push("/attendance/shifts")}
                testID="admin-attendance-shifts"
              />
            ) : null}
            {attendance.settings ? (
              <ListRow
                icon={SlidersHorizontal}
                title={t("attSettings")}
                onPress={() => router.push("/attendance/settings")}
                testID="admin-attendance-settings"
              />
            ) : null}
            {attendance.report ? (
              <ListRow
                icon={FileBarChart}
                title={t("attReport")}
                subtitle={t("attReportHint")}
                onPress={() => router.push("/attendance/report")}
                testID="admin-attendance-report"
              />
            ) : null}
          </ListGroup>
        </SectionCard>
      ) : null}

      {performance.any ? (
        <SectionCard title={t("perfSection")} padded={false} testID="section-performance">
          <ListGroup>
            {performance.mine ? (
              <ListRow
                icon={ClipboardCheck}
                title={t("perfMine")}
                subtitle={t("perfMineHint")}
                onPress={() => router.push("/performance/mine")}
                testID="open-performance-mine"
              />
            ) : null}
            {performance.team ? (
              <ListRow
                icon={Users}
                title={t("perfTeam")}
                subtitle={t("perfTeamHint")}
                onPress={() => router.push("/performance/team")}
                testID="open-performance-team"
              />
            ) : null}
          </ListGroup>
        </SectionCard>
      ) : null}

      {training.any ? (
        <SectionCard title={t("trnSection")} padded={false} testID="section-training">
          <ListGroup>
            {training.anyMine ? (
              <ListRow
                icon={GraduationCap}
                title={t("trnMine")}
                subtitle={t("trnMineHint")}
                onPress={() => router.push("/training/mine")}
                testID="open-training-mine"
              />
            ) : null}
            {training.anyCatalogue ? (
              <ListRow
                icon={BookOpen}
                title={t("trnCatalogue")}
                subtitle={t("trnCatalogueHint")}
                onPress={() => router.push("/training/catalogue")}
                testID="open-training-catalogue"
              />
            ) : null}
            {training.team ? (
              <ListRow
                icon={Users}
                title={t("trnTeam")}
                subtitle={t("trnTeamHint")}
                onPress={() => router.push("/training/team")}
                testID="open-training-team"
              />
            ) : null}
          </ListGroup>
        </SectionCard>
      ) : null}

      {recruitment.any ? (
        <SectionCard title={t("recSection")} padded={false} testID="section-recruitment">
          <ListGroup>
            {recruitment.openings ? (
              <ListRow
                icon={Briefcase}
                title={t("recOpenings")}
                subtitle={t("recOpeningsHint")}
                onPress={() => router.push("/recruitment/openings")}
                testID="open-recruitment-openings"
              />
            ) : null}
            {recruitment.candidates ? (
              <ListRow
                icon={Users}
                title={t("recCandidates")}
                subtitle={t("recCandidatesHint")}
                onPress={() => router.push("/recruitment/candidates")}
                testID="open-recruitment-candidates"
              />
            ) : null}
            {recruitment.interviews ? (
              <ListRow
                icon={ClipboardCheck}
                title={t("recInterviews")}
                subtitle={t("recInterviewsHint")}
                onPress={() => router.push("/recruitment/interviews")}
                testID="open-recruitment-interviews"
              />
            ) : null}
          </ListGroup>
        </SectionCard>
      ) : null}

      {payroll.any ? (
        <SectionCard title={t("paySection")} padded={false} testID="section-payroll">
          <ListGroup>
            {payroll.mine ? (
              <ListRow
                icon={Receipt}
                title={t("payMyPayslips")}
                subtitle={t("payMyPayslipsHint")}
                onPress={() => router.push("/payroll/payslips")}
                testID="open-payslips"
              />
            ) : null}
            {payroll.runs ? (
              <ListRow
                icon={Calculator}
                title={t("payRuns")}
                subtitle={t("payRunsHint")}
                onPress={() => router.push("/payroll/runs")}
                testID="open-payroll-runs"
              />
            ) : null}
            {payroll.inputs ? (
              <ListRow
                icon={Pencil}
                title={t("payInputs")}
                subtitle={t("payInputsHint")}
                onPress={() => router.push("/payroll/inputs")}
                testID="open-payroll-inputs"
              />
            ) : null}
            {payroll.viewSetup ? (
              <ListRow
                icon={Layers}
                title={t("payComponents")}
                subtitle={t("payComponentsHint")}
                onPress={() => router.push("/payroll/components")}
                testID="open-payroll-components"
              />
            ) : null}
            {payroll.viewSetup ? (
              <ListRow
                icon={Layers}
                title={t("payOvertime")}
                subtitle={t("payOvertimeHint")}
                onPress={() => router.push("/payroll/overtime")}
                testID="open-payroll-overtime"
              />
            ) : null}
            {payroll.viewSetup ? (
              <ListRow
                icon={Layers}
                title={t("payStatutory")}
                subtitle={t("payStatutoryHint")}
                onPress={() => router.push("/payroll/statutory")}
                testID="open-payroll-statutory"
              />
            ) : null}
            {payroll.viewSetup ? (
              <ListRow
                icon={Layers}
                title={t("payAttendanceEffects")}
                subtitle={t("payAttendanceEffectsHint")}
                onPress={() => router.push("/payroll/attendance-effects")}
                testID="open-payroll-attendance-effects"
              />
            ) : null}
            {payroll.viewSetup ? (
              <ListRow
                icon={Layers}
                title={t("payStructures")}
                subtitle={t("payStructuresHint")}
                onPress={() => router.push("/payroll/structures")}
                testID="open-payroll-structures"
              />
            ) : null}
            {payroll.salaryChanges ? (
              <ListRow
                icon={Wallet}
                title={t("payScEntry")}
                subtitle={t("payScEntryHint")}
                onPress={() => router.push("/payroll/salary-changes")}
                testID="open-payroll-salary-changes"
              />
            ) : null}
            {payroll.settlements ? (
              <ListRow
                icon={Wallet}
                title={t("stlEntry")}
                subtitle={t("stlEntryHint")}
                onPress={() => router.push("/payroll/settlements")}
                testID="open-payroll-settlements"
              />
            ) : null}
            {payroll.imports ? (
              <ListRow
                icon={FileSpreadsheet}
                title={t("payImports")}
                subtitle={t("payImportsHint")}
                onPress={() => router.push("/payroll/imports")}
                testID="open-payroll-imports"
              />
            ) : null}
          </ListGroup>
        </SectionCard>
      ) : null}

      {work.any ? (
        <SectionCard title={t("workSection")} padded={false} testID="section-work">
          <ListGroup>
            {work.reqMine ? (
              <ListRow
                icon={ClipboardList}
                title={t("reqMine")}
                subtitle={t("reqMineHint")}
                onPress={() => router.push("/requisitions")}
                testID="open-requisitions"
              />
            ) : null}
            {work.reqTeam ? (
              <ListRow
                icon={ClipboardList}
                title={t("reqTeam")}
                subtitle={t("reqTeamHint")}
                onPress={() => router.push("/requisitions/team")}
                testID="open-requisitions-team"
              />
            ) : null}
            {work.reqReport ? (
              <ListRow
                icon={FileBarChart}
                title={t("reqReport")}
                subtitle={t("reqReportHint")}
                onPress={() => router.push("/requisitions/report")}
                testID="open-requisitions-report"
              />
            ) : null}
            {work.tasksMine ? (
              <ListRow
                icon={ClipboardCheck}
                title={t("tskMine")}
                subtitle={t("tskMineHint")}
                onPress={() => router.push("/tasks")}
                testID="open-tasks"
              />
            ) : null}
            {work.tasksTeam ? (
              <ListRow
                icon={Users}
                title={t("tskTeam")}
                subtitle={t("tskTeamHint")}
                onPress={() => router.push("/tasks/team")}
                testID="open-tasks-team"
              />
            ) : null}
            {work.tasksReport ? (
              <ListRow
                icon={FileBarChart}
                title={t("tskReport")}
                subtitle={t("tskReportHint")}
                onPress={() => router.push("/tasks/report")}
                testID="open-tasks-report"
              />
            ) : null}
            {work.projects ? (
              <ListRow
                icon={LayoutList}
                title={t("prjTitle")}
                subtitle={t("prjHint")}
                onPress={() => router.push("/projects")}
                testID="open-projects"
              />
            ) : null}
            {work.projectsReport ? (
              <ListRow
                icon={FileBarChart}
                title={t("prjReport")}
                subtitle={t("prjReportHint")}
                onPress={() => router.push("/projects/report")}
                testID="open-projects-report"
              />
            ) : null}
            {work.formsFill ? (
              <ListRow
                icon={FileText}
                title={t("frmTitle")}
                subtitle={t("frmHint")}
                onPress={() => router.push("/forms")}
                testID="open-forms"
              />
            ) : null}
            {work.formsRead ? (
              <ListRow
                icon={FileText}
                title={t("frmSubmissions")}
                subtitle={t("frmSubmissionsHint")}
                onPress={() => router.push("/forms/submissions")}
                testID="open-form-submissions"
              />
            ) : null}
            {work.reqTypes ? (
              <ListRow
                icon={Cog}
                title={t("reqTypes")}
                subtitle={t("reqTypesHint")}
                onPress={() => router.push("/admin/requisition-types")}
                testID="open-requisition-types"
              />
            ) : null}
            {work.formsManage ? (
              <ListRow
                icon={Cog}
                title={t("frmManage")}
                subtitle={t("frmManageHint")}
                onPress={() => router.push("/admin/forms")}
                testID="open-forms-manage"
              />
            ) : null}
          </ListGroup>
        </SectionCard>
      ) : null}

      {finance.any ? (
        <SectionCard title={t("finSection")} padded={false} testID="section-finance">
          <ListGroup>
            {finance.myClaims ? (
              <ListRow
                icon={Receipt}
                title={t("finMenuMyClaims")}
                subtitle={t("finMenuMyClaimsHint")}
                onPress={() => router.push("/finance/expenses")}
                testID="open-claims"
              />
            ) : null}
            {finance.teamClaims ? (
              <ListRow
                icon={Users}
                title={t("finMenuTeamClaims")}
                subtitle={t("finMenuTeamClaimsHint")}
                onPress={() => router.push("/finance/expenses/team")}
                testID="open-claims-team"
              />
            ) : null}
            {finance.pay ? (
              <ListRow
                icon={Banknote}
                title={t("finMenuPayable")}
                subtitle={t("finMenuPayableHint")}
                onPress={() => router.push("/finance/payable")}
                testID="open-payable"
              />
            ) : null}
            {finance.myAdvances ? (
              <ListRow
                icon={HandCoins}
                title={t("finMenuMyAdvances")}
                subtitle={t("finMenuMyAdvancesHint")}
                onPress={() => router.push("/finance/advances")}
                testID="open-advances"
              />
            ) : null}
            {finance.teamAdvances ? (
              <ListRow
                icon={HandCoins}
                title={t("finMenuTeamAdvances")}
                subtitle={t("finMenuTeamAdvancesHint")}
                onPress={() => router.push("/finance/advances/team")}
                testID="open-advances-team"
              />
            ) : null}
            {finance.budgetsView ? (
              <ListRow
                icon={PiggyBank}
                title={t("finMenuBudgets")}
                subtitle={t("finMenuBudgetsHint")}
                onPress={() => router.push("/finance/budgets")}
                testID="open-budgets"
              />
            ) : null}
            {finance.categories ? (
              <ListRow
                icon={Tag}
                title={t("finMenuCategories")}
                subtitle={t("finMenuCategoriesHint")}
                onPress={() => router.push("/finance/categories")}
                testID="open-categories"
              />
            ) : null}
            {finance.reports ? (
              <ListRow
                icon={FileBarChart}
                title={t("finMenuReports")}
                subtitle={t("finMenuReportsHint")}
                onPress={() => router.push("/finance/reports")}
                testID="open-finance-reports"
              />
            ) : null}
          </ListGroup>
        </SectionCard>
      ) : null}

      {sales.any ? (
        <SectionCard title={t("salSection")} padded={false} testID="section-sales">
          <ListGroup>
            {sales.parties ? (
              <ListRow
                icon={Building2}
                title={t("salMenuParties")}
                subtitle={t("salMenuPartiesHint")}
                onPress={() => router.push("/sales/customers")}
                testID="open-parties"
              />
            ) : null}
            {sales.quotations ? (
              <ListRow
                icon={FileText}
                title={t("salMenuQuotations")}
                subtitle={t("salMenuQuotationsHint")}
                onPress={() => router.push("/sales/quotations")}
                testID="open-quotations"
              />
            ) : null}
            {sales.invoices ? (
              <ListRow
                icon={Receipt}
                title={t("salMenuInvoices")}
                subtitle={t("salMenuInvoicesHint")}
                onPress={() => router.push("/sales/invoices")}
                testID="open-invoices"
              />
            ) : null}
            {sales.reports ? (
              <ListRow
                icon={FileBarChart}
                title={t("salMenuReports")}
                subtitle={t("salMenuReportsHint")}
                onPress={() => router.push("/sales/reports")}
                testID="open-sales-reports"
              />
            ) : null}
            {sales.settings ? (
              <ListRow
                icon={SlidersHorizontal}
                title={t("salMenuSettings")}
                subtitle={t("salMenuSettingsHint")}
                onPress={() => router.push("/sales/settings")}
                testID="open-sales-settings"
              />
            ) : null}
          </ListGroup>
        </SectionCard>
      ) : null}

      {hasAdminAreas(me) || workflows || hr.configure || hr.viewOnboarding ? (
        <SectionCard title={t("administration")} padded={false} testID="section-administration">
          <ListGroup>
            {areas.organization ? (
              <ListRow
                icon={Building2}
                title={t("adminOrganization")}
                subtitle={t("adminOrganizationHint")}
                onPress={() => router.push("/admin/organization")}
                testID="admin-organization"
              />
            ) : null}
            {areas.users ? (
              <ListRow
                icon={UserCog}
                title={t("adminUsers")}
                subtitle={t("adminUsersHint")}
                onPress={() => router.push("/admin/users")}
                testID="admin-users"
              />
            ) : null}
            {areas.accessLevels ? (
              <ListRow
                icon={ShieldCheck}
                title={t("adminAccessLevels")}
                subtitle={t("adminAccessLevelsHint")}
                onPress={() => router.push("/admin/roles")}
                testID="admin-roles"
              />
            ) : null}
            {areas.modules ? (
              <ListRow
                icon={Blocks}
                title={t("adminModules")}
                subtitle={t("adminModulesHint")}
                onPress={() => router.push("/admin/modules")}
                testID="admin-modules"
              />
            ) : null}
            {areas.audit ? (
              <ListRow
                icon={ScrollText}
                title={t("adminAudit")}
                subtitle={t("adminAuditHint")}
                onPress={() => router.push("/admin/audit")}
                testID="admin-audit"
              />
            ) : null}
            {areas.jobs ? (
              <ListRow
                icon={Cog}
                title={t("adminJobs")}
                subtitle={t("adminJobsHint")}
                onPress={() => router.push("/admin/jobs")}
                testID="admin-jobs"
              />
            ) : null}
            {workflows ? (
              <ListRow
                icon={GitBranch}
                title={t("adminWorkflows")}
                subtitle={t("adminWorkflowsHint")}
                onPress={() => router.push("/admin/workflows")}
                testID="admin-workflows"
              />
            ) : null}
            {hr.configure ? (
              <ListRow
                icon={LayoutList}
                title={t("adminHrFields")}
                subtitle={t("adminHrFieldsHint")}
                onPress={() => router.push("/hr/fields")}
                testID="admin-hr-fields"
              />
            ) : null}
            {hr.configure ? (
              <ListRow
                icon={FileText}
                title={t("adminHrDocumentTypes")}
                subtitle={t("adminHrDocumentTypesHint")}
                onPress={() => router.push("/hr/document-types")}
                testID="admin-hr-document-types"
              />
            ) : null}
            {hr.configure || hr.viewOnboarding ? (
              <ListRow
                icon={ClipboardList}
                title={t("adminHrTemplates")}
                subtitle={t("adminHrTemplatesHint")}
                onPress={() => router.push("/hr/templates")}
                testID="admin-hr-templates"
              />
            ) : null}
            {areas.logins ? (
              <ListRow
                icon={History}
                title={t("adminLogins")}
                subtitle={t("adminLoginsHint")}
                onPress={() => router.push("/admin/logins")}
                testID="admin-logins"
              />
            ) : null}
          </ListGroup>
        </SectionCard>
      ) : null}

      <PushSettings />

      <SectionCard title={t("security")} padded={false}>
        <ListGroup>
          <ListRow
            icon={KeyRound}
            title={t("changePassword")}
            onPress={() => router.push("/password")}
            testID="open-password"
          />
          <ListRow
            icon={ShieldCheck}
            title={t("tsTitle")}
            subtitle={t("tsHint")}
            onPress={() => router.push("/two-step")}
            testID="open-two-step"
          />
          <ListRow
            icon={Smartphone}
            title={t("signOutEverywhere")}
            subtitle={t("signOutEverywhereHint")}
            onPress={() => void manager.logout(true)}
            testID="sign-out-all"
          />
        </ListGroup>
      </SectionCard>

      <SectionCard title={t("server")} padded={false} testID="section-server">
        <ListGroup>
          <ListRow icon={Server} title={t("serverAddressLabel")} value={serverUrl} />
          <ListRow icon={ServerCog} title={t("serverVersion")} value={info?.server_version} />
          <ListRow
            icon={Layers}
            title={t("apiVersions")}
            value={info?.supported_api_versions.join(", ")}
          />
          <ListRow icon={Info} title={t("appVersion")} value={APP_VERSION} />
          <ListRow
            icon={ArrowLeftRight}
            title={t("changeServer")}
            onPress={() => void manager.changeServer()}
            testID="leave-server"
          />
        </ListGroup>
      </SectionCard>

      <Button
        label={t("signOut")}
        kind="danger"
        icon={LogOut}
        onPress={() => void manager.logout()}
        testID="sign-out"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", gap: space.lg },
  roles: { flexDirection: "row", flexWrap: "wrap", gap: space.sm, marginTop: space.lg },
});
