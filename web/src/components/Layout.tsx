import { employeesList } from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import {
  Banknote,
  BookOpen,
  Blocks,
  GraduationCap,
  HandCoins,
  PiggyBank,
  Tags,
  Building2,
  CalendarCheck,
  CalendarCog,
  CalendarRange,
  Clock,
  CheckSquare,
  CircleUser,
  ClipboardList,
  Briefcase,
  ClipboardCheck,
  ListChecks,
  PackageCheck,
  FileBarChart,
  Contact,
  FileSignature,
  FileSpreadsheet,
  ReceiptText,
  FileText,
  FolderKanban,
  GitBranch,
  Globe,
  History,
  IdCard,
  LayoutDashboard,
  LogOut,
  ChevronDown,
  Megaphone,
  MessageSquare,
  FolderOpen,
  CalendarDays,
  Menu as MenuIcon,
  Network,
  Cog,
  Printer,
  Receipt,
  Upload,
  WalletCards,
  Settings2,
  ScrollText,
  ShieldCheck,
  UserCheck,
  UserCog,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router";

import { call } from "../api";
import markImage from "../assets/brand/mark-128.png";
import wordmark from "../assets/brand/wordmark.png";
import wordmarkDark from "../assets/brand/wordmark-dark.png";
import { attendanceOn } from "../attendanceData";
import { hrOn } from "../hrData";
import { perfOn } from "../performanceData";
import { trainOn } from "../trainingData";
import { isOn } from "../workData";
import {
  announcementsOn,
  calendarOn,
  documentsOn,
  messagingOn,
  useAnnouncementsSummary,
  useMessagingSummary,
} from "../commData";
import { mayInvoices, mayParties, mayQuotations, mayReports, maySettings } from "../salesData";
import { mayOpenReportsHub } from "../reportsData";
import { settlementsOn } from "../offboardingData";
import { mayViewRuns, payrollOn } from "../payrollData";
import { approvalsAvailable, usePendingApprovals, useApprovalsAvailable } from "../leaveData";
import {
  can,
  featureOn,
  heldWith,
  moduleOn,
  reachBeyondOwn,
  reachesOthers,
  reportCodes,
} from "../permissions";
import { useSession } from "../session";
import { t, type MessageKey } from "../strings";
import { Avatar, PersonCell } from "./Avatar";
import { NotificationBell } from "./Notifications";
import { Menu, MenuItem, MenuLink, MenuSeparator } from "./Menu";
import { SidebarRail, belongsTo } from "./SidebarRail";
import { ORGANIZATION_ROUTES, organizationTabs } from "./SectionTabs";
import { SearchField } from "./ui";

type Item = {
  to: string;
  label: MessageKey;
  icon: LucideIcon;
  visible: boolean;
  /** Number shown beside the label (screen readers get it as a description). */
  badge?: number;
  /** What a screen reader hears for the badge (the default counts decisions waiting). */
  badgeLabel?: MessageKey;
  /** Reaches other people's records, a team, a report or a setting: not in the short menu. */
  wide?: boolean;
  /** Permissions that keep a wide entry in the short menu when held beyond the own scope. */
  via?: readonly string[];
  /** Other pages that belong to this entry: it stays marked while one of them is open. */
  also?: readonly string[];
};
type Group = { label: MessageKey | null; items: Item[] };

export function navigation(
  me: ReturnType<typeof useSession>["me"],
  pending = 0,
  badges: { announcements?: number; messages?: number } = {},
): Group[] {
  const leave = moduleOn(me, "leave");
  const approvals = approvalsAvailable(me);
  const short = !reachBeyondOwn(me);
  const groups: Group[] = [
    {
      label: null,
      items: [
        { to: "/", label: "home", icon: LayoutDashboard, visible: true },
        {
          to: "/employees",
          wide: true,
          label: "people",
          icon: Users,
          visible: moduleOn(me, "people") && can(me, "people.employee.view"),
        },
        {
          to: organizationTabs(me)[0]?.to ?? "/departments",
          also: ORGANIZATION_ROUTES,
          wide: true,
          label: "navOrganization",
          icon: Network,
          visible: organizationTabs(me).length > 0,
        },
        {
          to: "/reports",
          wide: true,
          via: reportCodes(me),
          label: "navReports",
          icon: FileBarChart,
          visible: mayOpenReportsHub(me),
        },
        {
          to: "/my-hr",
          label: "hrNavMine",
          icon: IdCard,
          // Linked accounts use My profile (account menu); this entry stays only for onboarding
          // helpers without an employee record.
          visible: hrOn(me) && !me?.employee && hrOn(me, "onboarding"),
        },
        {
          to: "/approvals",
          label: "approvals",
          icon: CheckSquare,
          visible: approvals,
          badge: pending,
        },
      ],
    },
    {
      label: "navCommunication",
      items: [
        {
          to: "/announcements",
          label: "cmNavAnnouncements",
          icon: Megaphone,
          visible: announcementsOn(me),
          badge: badges.announcements,
          badgeLabel: "cmUnreadBadge",
        },
        {
          to: "/messaging",
          label: "cmNavMessages",
          icon: MessageSquare,
          visible: messagingOn(me),
          badge: badges.messages,
          badgeLabel: "cmUnreadBadge",
        },
        { to: "/documents", label: "cmNavDocuments", icon: FolderOpen, visible: documentsOn(me) },
        { to: "/calendar", label: "cmNavCalendar", icon: CalendarDays, visible: calendarOn(me) },
      ],
    },
    {
      label: "navLeave",
      items: [
        {
          to: "/leave",
          label: "myLeave",
          icon: CalendarCheck,
          visible:
            leave && featureOn(me, "leave", "applications") && can(me, "leave.application.apply"),
        },
        {
          to: "/leave/team",
          wide: true,
          via: ["leave.application.view"],
          label: "teamLeave",
          icon: CalendarRange,
          visible:
            leave && featureOn(me, "leave", "applications") && can(me, "leave.application.view"),
        },
        {
          to: "/leave/report",
          wide: true,
          via: ["leave.report.view"],
          label: "leaveReport",
          icon: FileBarChart,
          visible: leave && featureOn(me, "leave", "reports") && can(me, "leave.report.view"),
        },
        {
          to: "/leave/settings",
          wide: true,
          via: ["leave.type.manage"],
          label: "leaveSettings",
          icon: CalendarCog,
          visible: leave && featureOn(me, "leave", "types") && can(me, "leave.type.manage"),
        },
      ],
    },
    {
      label: "navAttendance",
      items: [
        {
          to: "/attendance",
          label: "attMine",
          icon: Clock,
          visible: attendanceOn(me, "checkin") && can(me, "attendance.record.checkin"),
        },
        {
          to: "/attendance/team",
          wide: true,
          via: ["attendance.record.view"],
          label: "attTeam",
          icon: UserCheck,
          visible: attendanceOn(me, "checkin") && can(me, "attendance.record.view"),
        },
        {
          to: "/attendance/report",
          wide: true,
          via: ["attendance.report.view"],
          label: "attReport",
          icon: ClipboardCheck,
          visible: attendanceOn(me, "reports") && can(me, "attendance.report.view"),
        },
        {
          to: "/attendance/settings",
          wide: true,
          via: ["attendance.settings.manage", "attendance.shift.manage"],
          label: "attSettings",
          icon: Settings2,
          visible:
            attendanceOn(me) &&
            (can(me, "attendance.settings.manage") ||
              (attendanceOn(me, "shifts") && can(me, "attendance.shift.manage"))),
        },
      ],
    },
    {
      label: "navPayroll",
      items: [
        {
          to: "/payroll",
          wide: true,
          via: heldWith(me, "payroll."),
          label: "payNavHome",
          icon: WalletCards,
          visible:
            payrollOn(me) &&
            (mayViewRuns(me) ||
              [
                "input.manage",
                "import.manage",
                "component.manage",
                "structure.manage",
                "salary.manage",
              ].some((code) => can(me, `payroll.${code}`))),
        },
        {
          to: "/payroll/inputs",
          wide: true,
          via: ["payroll.input.manage"],
          label: "payNavInputs",
          icon: ClipboardList,
          visible: payrollOn(me, "runs") && can(me, "payroll.input.manage"),
        },
        {
          to: "/payroll/imports",
          wide: true,
          via: ["payroll.import.manage"],
          label: "payNavImports",
          icon: Upload,
          visible: payrollOn(me, "imports") && can(me, "payroll.import.manage"),
        },
        {
          to: "/payroll/salary-changes",
          wide: true,
          via: ["payroll.salary.approve", "payroll.salary.manage"],
          label: "payNavSalaryChanges",
          icon: WalletCards,
          visible:
            payrollOn(me, "structures") &&
            (can(me, "payroll.salary.approve") || can(me, "payroll.salary.manage")),
        },
        {
          to: "/payroll/runs",
          wide: true,
          via: heldWith(me, "payroll."),
          label: "payNavRuns",
          icon: Receipt,
          visible: payrollOn(me, "runs") && mayViewRuns(me),
        },
        {
          to: "/payroll/settlements",
          wide: true,
          via: ["payroll.settlement.manage", "payroll.salary.approve"],
          label: "stlNav",
          icon: Receipt,
          visible:
            settlementsOn(me) &&
            (can(me, "payroll.settlement.manage") || can(me, "payroll.salary.approve")),
        },
        {
          to: "/payroll/reports",
          wide: true,
          via: ["payroll.report.view"],
          label: "payNavReports",
          icon: FileBarChart,
          visible: payrollOn(me, "reports") && can(me, "payroll.report.view"),
        },
        {
          to: "/payroll/settings",
          wide: true,
          via: ["payroll.component.manage", "payroll.structure.manage"],
          label: "payNavSettings",
          icon: Settings2,
          visible:
            payrollOn(me, "structures") &&
            (can(me, "payroll.component.manage") || can(me, "payroll.structure.manage")),
        },
        {
          to: "/payroll/payslips",
          label: "payMyPayslips",
          icon: Receipt,
          visible: payrollOn(me, "payslips") && Boolean(me?.employee),
        },
      ],
    },
    {
      label: "navRequisitions",
      items: [
        {
          to: "/requisitions",
          label: "reqNavMine",
          icon: PackageCheck,
          visible: isOn(me, "requisitions", "requests") && can(me, "requisitions.request.create"),
        },
        {
          to: "/requisitions/team",
          wide: true,
          via: ["requisitions.request.view"],
          label: "reqNavTeam",
          icon: ClipboardList,
          visible: isOn(me, "requisitions", "requests") && can(me, "requisitions.request.view"),
        },
        {
          to: "/requisitions/report",
          wide: true,
          via: ["requisitions.report.view"],
          label: "reqNavReport",
          icon: FileBarChart,
          visible: isOn(me, "requisitions", "reports") && can(me, "requisitions.report.view"),
        },
        {
          to: "/requisitions/settings",
          wide: true,
          via: ["requisitions.type.manage"],
          label: "reqNavSettings",
          icon: Settings2,
          visible: isOn(me, "requisitions", "types") && can(me, "requisitions.type.manage"),
        },
      ],
    },
    {
      label: "recNav",
      items: [
        {
          to: "/recruitment/positions",
          label: "recNavPositions",
          icon: ClipboardList,
          visible:
            isOn(me, "recruitment", "positions") &&
            (can(me, "recruitment.position.request") || can(me, "recruitment.hiring.manage")),
        },
        {
          to: "/recruitment/openings",
          wide: true,
          via: ["recruitment.hiring.manage"],
          label: "recNavOpenings",
          icon: Briefcase,
          visible: isOn(me, "recruitment", "openings") && can(me, "recruitment.hiring.manage"),
        },
        {
          to: "/recruitment/candidates",
          label: "recNavCandidates",
          icon: Users,
          visible:
            isOn(me, "recruitment", "candidates") &&
            (can(me, "recruitment.hiring.manage") || can(me, "recruitment.interview.conduct")),
          also: ["/recruitment/candidates/"],
        },
        {
          to: "/recruitment/interviews",
          label: "recNavInterviews",
          icon: ClipboardCheck,
          visible:
            isOn(me, "recruitment", "interviews") && can(me, "recruitment.interview.conduct"),
        },
        {
          to: "/recruitment/settings",
          wide: true,
          via: ["recruitment.hiring.manage"],
          label: "recNavSettings",
          icon: Settings2,
          visible: isOn(me, "recruitment", "openings") && can(me, "recruitment.hiring.manage"),
        },
        {
          to: "/recruitment/addon",
          wide: true,
          via: ["recruitment.addon.manage"],
          label: "recNavAddon",
          icon: Globe,
          visible: isOn(me, "recruitment", "careers") && can(me, "recruitment.addon.manage"),
        },
      ],
    },
    {
      label: "perfNav",
      items: [
        {
          to: "/performance",
          label: "perfNavMine",
          icon: ClipboardCheck,
          visible: perfOn(me, "cycles") && Boolean(me?.employee),
        },
        {
          to: "/performance/team",
          wide: true,
          via: ["performance.review.conduct", "performance.review.view_all"],
          label: "perfNavTeam",
          icon: Users,
          visible:
            perfOn(me, "cycles") &&
            (can(me, "performance.review.conduct") || can(me, "performance.review.view_all")),
        },
        {
          to: "/performance/cycles",
          wide: true,
          via: ["performance.cycle.manage"],
          label: "perfNavCycles",
          icon: CalendarRange,
          visible: perfOn(me, "cycles") && can(me, "performance.cycle.manage"),
        },
      ],
    },
    {
      label: "trnNav",
      items: [
        {
          to: "/training",
          label: "trnNavMine",
          icon: GraduationCap,
          visible: trainOn(me, "catalogue") && Boolean(me?.employee),
        },
        {
          to: "/training/team",
          wide: true,
          via: ["training.enrolment.manage", "training.report.view"],
          label: "trnNavTeam",
          icon: Users,
          visible:
            trainOn(me, "catalogue") &&
            Boolean(me?.employee) &&
            (reachBeyondOwn(me) || can(me, "training.enrolment.manage")),
        },
        {
          to: "/training/admin",
          wide: true,
          via: ["training.catalogue.manage", "training.enrolment.manage"],
          label: "trnNavAdmin",
          icon: BookOpen,
          visible:
            trainOn(me, "catalogue") &&
            (can(me, "training.catalogue.manage") || can(me, "training.enrolment.manage")),
        },
        {
          to: "/training/report",
          wide: true,
          via: ["training.report.view"],
          label: "trnNavReport",
          icon: FileBarChart,
          visible: trainOn(me, "catalogue") && can(me, "training.report.view"),
        },
      ],
    },
    {
      label: "navTasksProjects",
      items: [
        {
          to: "/tasks",
          label: "tskNavMine",
          icon: ListChecks,
          visible: isOn(me, "tasks", "tasks") && can(me, "tasks.task.create"),
        },
        {
          to: "/tasks/team",
          wide: true,
          via: ["tasks.task.view"],
          label: "tskNavTeam",
          icon: Users,
          visible: isOn(me, "tasks", "tasks") && can(me, "tasks.task.view"),
        },
        {
          to: "/tasks/report",
          wide: true,
          via: ["tasks.report.view"],
          label: "tskNavReport",
          icon: FileBarChart,
          visible: isOn(me, "tasks", "reports") && can(me, "tasks.report.view"),
        },
        {
          to: "/projects",
          label: "prjNavProjects",
          icon: FolderKanban,
          visible:
            isOn(me, "projects", "projects") &&
            (Boolean(me?.employee) ||
              ["view", "manage", "create"].some((x) => can(me, `projects.project.${x}`))),
        },
        {
          to: "/projects/report",
          wide: true,
          via: ["projects.report.view"],
          label: "prjNavReport",
          icon: FileBarChart,
          visible: isOn(me, "projects", "reports") && can(me, "projects.report.view"),
        },
      ],
    },
    {
      label: "navForms",
      items: [
        {
          to: "/forms",
          label: "frmNavForms",
          icon: FileText,
          visible: isOn(me, "forms", "submissions") && can(me, "forms.submission.create"),
        },
        {
          to: "/forms/submissions",
          wide: true,
          via: ["forms.submission.view"],
          label: "frmNavSubmissions",
          icon: ClipboardCheck,
          visible: isOn(me, "forms", "submissions") && can(me, "forms.submission.view"),
        },
        {
          to: "/forms/manage",
          wide: true,
          via: ["forms.form.manage"],
          label: "frmNavManage",
          icon: Cog,
          visible: isOn(me, "forms", "forms") && can(me, "forms.form.manage"),
        },
      ],
    },
    {
      label: "navFinance",
      items: [
        {
          to: "/finance/expenses",
          label: "finNavExpenses",
          icon: Receipt,
          visible: isOn(me, "finance", "expenses") && can(me, "finance.expense.create"),
        },
        {
          to: "/finance/expenses/team",
          wide: true,
          via: ["finance.expense.view"],
          label: "finNavTeam",
          icon: ClipboardList,
          visible: isOn(me, "finance", "expenses") && can(me, "finance.expense.view"),
        },
        {
          to: "/finance/reimbursements",
          wide: true,
          via: ["finance.reimbursement.manage"],
          label: "finNavPayments",
          icon: Banknote,
          visible: isOn(me, "finance", "reimbursements") && can(me, "finance.reimbursement.manage"),
        },
        {
          to: "/finance/advances",
          label: "finNavAdvances",
          icon: HandCoins,
          visible: isOn(me, "finance", "advances") && can(me, "finance.advance.create"),
        },
        {
          to: "/finance/advances/team",
          wide: true,
          via: ["finance.advance.view"],
          label: "finNavTeamAdvances",
          icon: Users,
          visible: isOn(me, "finance", "advances") && can(me, "finance.advance.view"),
        },
        {
          to: "/finance/budgets",
          wide: true,
          via: ["finance.budget.view"],
          label: "finNavBudgets",
          icon: PiggyBank,
          visible: isOn(me, "finance", "budgets") && can(me, "finance.budget.view"),
        },
        {
          to: "/finance/reports",
          wide: true,
          via: ["finance.report.view"],
          label: "finNavReports",
          icon: FileBarChart,
          visible: isOn(me, "finance", "reports") && can(me, "finance.report.view"),
        },
        {
          to: "/finance/settings",
          wide: true,
          via: ["finance.category.manage"],
          label: "finNavSettings",
          icon: Tags,
          visible: isOn(me, "finance", "expenses") && can(me, "finance.category.manage"),
        },
      ],
    },
    {
      label: "navSales",
      items: [
        {
          to: "/sales/customers",
          label: "salNavParties",
          icon: Contact,
          visible: mayParties(me),
        },
        {
          to: "/sales/quotations",
          label: "salNavQuotations",
          icon: FileSignature,
          visible: mayQuotations(me),
        },
        {
          to: "/sales/invoices",
          label: "salNavInvoices",
          icon: ReceiptText,
          visible: mayInvoices(me),
        },
        {
          to: "/sales/reports",
          wide: true,
          via: ["sales.report.view"],
          label: "salNavReports",
          icon: FileSpreadsheet,
          visible: mayReports(me),
        },
        {
          to: "/sales/settings",
          wide: true,
          via: ["sales.settings.manage", "sales.item.manage", "sales.tax.manage"],
          label: "salNavSettings",
          icon: Cog,
          visible: maySettings(me),
        },
      ],
    },
    {
      label: "navAdministration",
      items: [
        {
          to: "/organization",
          label: "organization",
          icon: Building2,
          visible: can(me, "organization.profile.view"),
        },
        { to: "/users", label: "users", icon: UserCog, visible: can(me, "accounts.user.view") },
        { to: "/roles", label: "roles", icon: ShieldCheck, visible: can(me, "accounts.role.view") },
        {
          to: "/modules",
          label: "modules",
          icon: Blocks,
          visible: can(me, "modules.config.manage"),
        },
        {
          to: "/settings/hr",
          via: ["hr.field.manage"],
          label: "hrNavSettings",
          icon: ClipboardList,
          visible: hrOn(me) && can(me, "hr.field.manage"),
        },
        {
          to: "/settings/approvals",
          label: "approvalWorkflows",
          icon: GitBranch,
          visible: approvals && can(me, "approvals.workflow.manage"),
        },
        { to: "/audit", label: "auditLog", icon: ScrollText, visible: can(me, "audit.log.view") },
        {
          to: "/settings/print",
          label: "prnNav",
          icon: Printer,
          visible: can(me, "printing.design.manage"),
        },
        {
          to: "/settings/jobs",
          label: "jobsNav",
          icon: Cog,
          visible: can(me, "jobs.failed.view"),
        },
        {
          to: "/login-history",
          label: "loginHistory",
          icon: History,
          visible: can(me, "audit.login_history.view"),
        },
      ],
    },
  ];
  // The short menu of a person whose rights stop at their own record. Menus only hide: the server
  // decides what a direct link may open.
  return groups.map((group) => ({
    ...group,
    items: group.items.map((item) => ({
      ...item,
      visible:
        item.visible &&
        !(
          short &&
          (item.wide || group.label === "navAdministration") &&
          !(item.via && reachesOthers(me, ...item.via))
        ),
    })),
  }));
}

const NAV_KEY = "orgflow.nav.";

/** The groups a person opened or closed by hand (kept per user on this browser). */
function readNavState(userId: string | undefined): Record<string, boolean> {
  if (!userId) return {};
  try {
    const raw = JSON.parse(window.localStorage.getItem(NAV_KEY + userId) ?? "{}");
    if (!raw || typeof raw !== "object") return {};
    return Object.fromEntries(
      Object.entries(raw as Record<string, unknown>).filter(([, v]) => typeof v === "boolean"),
    ) as Record<string, boolean>;
  } catch {
    return {};
  }
}

function writeNavState(userId: string | undefined, state: Record<string, boolean>): void {
  if (!userId) return;
  try {
    window.localStorage.setItem(NAV_KEY + userId, JSON.stringify(state));
  } catch {
    /* storage may be unavailable (private mode): the choice then lasts for this visit only */
  }
}

const COLLAPSED_KEY = "orgflow.nav.collapsed.";
const PHONE = "(max-width: 767px)";
const MIDDLE = "(min-width: 768px) and (max-width: 1023px)";

/** The sidebar toggle icon: a thin rounded panel with a divider, the same in both states. */
function SidebarIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      aria-hidden="true"
      className="sidebar-toggle-icon"
    >
      <rect x="2.75" y="3.25" width="14.5" height="13.5" rx="3.25" />
      <path d="M7.75 3.5v13" />
    </svg>
  );
}

function isMac(): boolean {
  return typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
}

function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (notify) => {
      const list = window.matchMedia?.(query);
      list?.addEventListener?.("change", notify);
      return () => list?.removeEventListener?.("change", notify);
    },
    () => window.matchMedia?.(query).matches ?? false,
    () => false,
  );
}

/** The person's own choice (true = collapsed); null while they have made none. */
function readCollapsed(userId: string | undefined): boolean | null {
  if (!userId) return null;
  try {
    const raw = window.localStorage.getItem(COLLAPSED_KEY + userId);
    return raw === "true" ? true : raw === "false" ? false : null;
  } catch {
    return null;
  }
}

/** Shell and navigation built from ``/me`` (visibility only; every call is enforced by the server). */
export function Layout() {
  const { me, signOut } = useSession();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const approvalsOn = useApprovalsAvailable();
  const pending = usePendingApprovals(approvalsOn).data ?? 0;
  const unreadAnnouncements = useAnnouncementsSummary(announcementsOn(me)).data?.unread ?? 0;
  const unreadMessages = useMessagingSummary(messagingOn(me)).data?.unread_messages ?? 0;
  const groups = navigation(me, pending, {
    announcements: unreadAnnouncements,
    messages: unreadMessages,
  })
    .map((group) => ({ ...group, items: group.items.filter((item) => item.visible) }))
    .filter((group) => group.items.length > 0);
  const current = groups
    .flatMap((group) => group.items)
    .filter((item) =>
      item.to === "/"
        ? pathname === "/"
        : [item.to, ...(item.also ?? [])].some((to) => pathname.startsWith(to)),
    )
    .sort((a, b) => b.to.length - a.to.length)[0];
  const currentGroup = groups.find((group) => current && group.items.includes(current))?.label;
  const userId = me?.user.id;
  const [chosen, setChosen] = useState<Record<string, boolean>>(() => readNavState(userId));
  const [touched, setTouched] = useState(false);
  const phone = useMedia(PHONE);
  const middle = useMedia(MIDDLE);
  const [collapsedChoice, setCollapsedChoice] = useState<boolean | null>(() =>
    readCollapsed(userId),
  );
  // Desktop starts expanded, a tablet width starts collapsed; a choice made by hand wins. The
  // phone keeps the drawer.
  const collapsed = !phone && (collapsedChoice ?? middle);
  function toggleCollapsed() {
    const next = !collapsed;
    setCollapsedChoice(next);
    if (userId) {
      try {
        window.localStorage.setItem(COLLAPSED_KEY + userId, String(next));
      } catch {
        /* storage may be unavailable: the choice then lasts for this visit only */
      }
    }
  }
  const shortcut = isMac() ? "\u2318\u21E7S" : "Ctrl+Shift+S";
  // Ctrl+Shift+S (Cmd+Shift+S on a Mac) toggles the sidebar, except while typing in a field.
  useEffect(() => {
    if (phone) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || !event.shiftKey || event.altKey) return;
      if (event.key.toLowerCase() !== "s") return;
      const target = event.target as HTMLElement | null;
      if (
        target?.closest("input, textarea, select, [contenteditable]:not([contenteditable=false])")
      )
        return;
      event.preventDefault();
      toggleCollapsed();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });
  // Only a choice made by hand is stored (signing in alone leaves the storage empty).
  useEffect(() => {
    if (touched) writeNavState(userId, chosen);
  }, [touched, chosen, userId]);
  // A group opened or closed by hand stays so; the group of the current page is open until then.
  const isOpen = (label: MessageKey) => chosen[label] ?? label === currentGroup;
  function toggle(label: MessageKey) {
    setTouched(true);
    setChosen((now) => ({ ...now, [label]: !(now[label] ?? label === currentGroup) }));
  }
  const context = current ? t(current.label) : pathname.startsWith("/account") ? t("account") : "";
  const name = me?.employee?.full_name || me?.user.display_name || me?.user.email || "";

  const [seenPath, setSeenPath] = useState(pathname);
  if (seenPath !== pathname) {
    setSeenPath(pathname);
    setOpen(false);
    if (currentGroup && chosen[currentGroup] === false) {
      setTouched(true);
      setChosen((now) => {
        const next = { ...now };
        delete next[currentGroup];
        return next;
      });
    }
  }
  const sidebarRef = useRef<HTMLElement>(null);
  const drawer = open && phone;
  // The phone drawer: Escape closes it, Tab stays inside it, the page behind does not scroll.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        menuButton.current?.focus();
        return;
      }
      if (event.key !== "Tab" || !sidebarRef.current) return;
      const stops = Array.from(
        sidebarRef.current.querySelectorAll<HTMLElement>("a[href], button:not([disabled])"),
      ).filter((el) => !el.closest("[hidden]") && el.offsetParent !== null);
      if (stops.length === 0) return;
      const first = stops[0]!;
      const last = stops[stops.length - 1]!;
      const active = document.activeElement;
      if (!sidebarRef.current.contains(active)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);
  useEffect(() => {
    if (!drawer) return;
    document.body.classList.add("nav-locked");
    sidebarRef.current?.querySelector<HTMLElement>(".sidebar-close")?.focus();
    return () => document.body.classList.remove("nav-locked");
  }, [drawer]);

  return (
    <div
      className="shell"
      data-nav-open={open || undefined}
      data-collapsed={collapsed || undefined}
    >
      <a href="#main" className="skip-link">
        {t("skipToContent")}
      </a>
      <aside className="sidebar" id="sidebar" ref={sidebarRef}>
        <div className="sidebar-brand">
          <img src={markImage} alt="" width={32} height={32} className="sidebar-mark" />
          <img
            src={wordmark}
            alt={t("appName")}
            width={900}
            height={221}
            className="sidebar-wordmark wordmark-light"
          />
          <img
            src={wordmarkDark}
            alt=""
            aria-hidden="true"
            width={900}
            height={221}
            className="sidebar-wordmark wordmark-dark"
          />
          <button
            type="button"
            className="sidebar-toggle"
            aria-expanded={!collapsed}
            aria-controls="sidebar"
            aria-label={collapsed ? t("sbOpen") : t("sbClose")}
            title={collapsed ? t("sbOpenTitle", { shortcut }) : t("sbCloseTitle", { shortcut })}
            onClick={toggleCollapsed}
          >
            <SidebarIcon />
          </button>
          <button
            type="button"
            className="sidebar-close"
            aria-label={t("closeMenu")}
            onClick={() => {
              setOpen(false);
              menuButton.current?.focus();
            }}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>
        <nav aria-label={t("mainNavigation")} className="sidebar-nav">
          {collapsed ? (
            <SidebarRail
              groups={groups}
              currentGroup={currentGroup}
              closeSignal={pathname}
              onNavigate={() => setOpen(false)}
            />
          ) : null}
          {(collapsed ? [] : groups).map((group, index) => {
            const label = group.label;
            const expanded = label === null || isOpen(label);
            const waiting = group.items.reduce((sum, item) => sum + (item.badge ?? 0), 0);
            return (
              <div key={label ?? "main"} className="nav-group">
                {label ? (
                  <div className="nav-group-label" id={`nav-${label}`}>
                    <button
                      type="button"
                      className="nav-group-toggle"
                      aria-expanded={expanded}
                      aria-controls={`navlist-${label}`}
                      onClick={() => toggle(label)}
                    >
                      <span>{t(label)}</span>
                      {!expanded && waiting > 0 ? (
                        <>
                          <span className="nav-badge" aria-hidden="true">
                            {waiting > 99 ? "99+" : waiting}
                          </span>
                          <span className="sr-only">
                            {t("navGroupWaiting", { count: waiting })}
                          </span>
                        </>
                      ) : null}
                      <ChevronDown size={16} aria-hidden="true" className="nav-group-chevron" />
                    </button>
                  </div>
                ) : null}
                <ul
                  id={label ? `navlist-${label}` : undefined}
                  aria-labelledby={label ? `nav-${label}` : undefined}
                  data-group={index}
                  hidden={!expanded}
                >
                  {group.items.map((item) => (
                    <li key={item.to}>
                      <NavLink
                        to={item.to}
                        onClick={() => setOpen(false)}
                        className={({ isActive }) =>
                          isActive || belongsTo(item, pathname) ? "active" : undefined
                        }
                        end={
                          item.to === "/" ||
                          item.to === "/leave" ||
                          item.to === "/attendance" ||
                          item.to === "/payroll" ||
                          item.to === "/performance" ||
                          item.to === "/training" ||
                          item.to === "/requisitions" ||
                          item.to === "/tasks" ||
                          item.to === "/projects" ||
                          item.to === "/forms" ||
                          item.to === "/finance/expenses" ||
                          item.to === "/finance/advances"
                        }
                        aria-describedby={item.badge ? `badge-${item.to.slice(1)}` : undefined}
                      >
                        <item.icon size={20} aria-hidden="true" />
                        {t(item.label)}
                        {item.badge ? (
                          <span className="nav-badge" aria-hidden="true">
                            {item.badge > 99 ? "99+" : item.badge}
                          </span>
                        ) : null}
                      </NavLink>
                      {item.badge ? (
                        <span id={`badge-${item.to.slice(1)}`} className="sr-only">
                          {t(item.badgeLabel ?? "waitingForYou", { count: item.badge })}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </nav>
        {me?.organization ? (
          <div className="sidebar-org">
            <Building2 size={16} aria-hidden="true" />
            <span title={me.organization.name}>{me.organization.name}</span>
          </div>
        ) : null}
      </aside>
      {/* Pointer-only backdrop: keyboard and screen-reader users close the drawer with its own
          Close button or Escape, so this layer is not announced. */}
      <div className="scrim" aria-hidden="true" onClick={() => setOpen(false)} />
      <div className="workspace">
        <header className="topbar">
          <button
            ref={menuButton}
            type="button"
            className="icon-button topbar-menu"
            aria-label={t("openMenu")}
            aria-controls="sidebar"
            aria-expanded={open}
            onClick={() => setOpen(true)}
          >
            <MenuIcon size={20} aria-hidden="true" />
          </button>
          <Link to="/" className="topbar-brand" aria-label={t("appName")}>
            <img src={markImage} alt="" width={28} height={28} />
            <span className="topbar-brand-text">{t("appName")}</span>
          </Link>
          <span className="topbar-context">{context}</span>
          {moduleOn(me, "people") && reachBeyondOwn(me) && can(me, "people.employee.view") ? (
            <PeopleSearch />
          ) : null}
          {messagingOn(me) ? (
            <TopShortcut
              to="/messaging"
              icon={MessageSquare}
              count={unreadMessages}
              label={t("cmShortcutMessages")}
              unreadLabel={t("cmShortcutMessagesUnread", { count: unreadMessages })}
            />
          ) : null}
          {me?.modules.some(
            (m) => m.key === "notifications" && m.features.includes("notifications.in-app"),
          ) ? (
            <NotificationBell />
          ) : null}
          <Menu
            label={t("accountMenu")}
            triggerClassName="account-button"
            caret
            trigger={
              <>
                <Avatar name={name} seed={me?.user.id} size={32} />
                <span className="account-name">{name}</span>
              </>
            }
            header={
              <PersonCell name={name} seed={me?.user.id} size={40} secondary={me?.user.email} />
            }
          >
            {me?.employee ? (
              <MenuLink to={`/employees/${me.employee.id}`} icon={IdCard}>
                {t("hmMyProfile")}
              </MenuLink>
            ) : null}
            <MenuLink to="/account" icon={CircleUser}>
              {t("hmAccountPassword")}
            </MenuLink>
            <MenuSeparator />
            <MenuItem icon={LogOut} onSelect={() => void signOut()}>
              {t("signOut")}
            </MenuItem>
          </Menu>
        </header>
        <main id="main" tabIndex={-1}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}

/** A top-bar link with an unread count (messages, announcements). */
function TopShortcut({
  to,
  icon: Icon,
  count,
  label,
  unreadLabel,
}: {
  to: string;
  icon: LucideIcon;
  count: number;
  label: string;
  unreadLabel: string;
}) {
  return (
    <Link
      to={to}
      className="icon-button bell-button top-shortcut"
      aria-label={count > 0 ? unreadLabel : label}
      title={label}
    >
      <Icon size={20} aria-hidden="true" />
      {count > 0 ? (
        <span className="bell-badge" aria-hidden="true">
          {count > 99 ? "99+" : count}
        </span>
      ) : null}
    </Link>
  );
}

/** Top-bar person search: results with avatars, Enter or click opens the profile. */
function PeopleSearch() {
  const navigate = useNavigate();
  const listId = useId();
  const [text, setText] = useState("");
  const [debounced, setDebounced] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(text.trim()), 200);
    return () => window.clearTimeout(timer);
  }, [text]);
  const results = useQuery({
    queryKey: ["people-search", debounced],
    queryFn: () => call(employeesList({ query: { q: debounced, page_size: 6 } })),
    enabled: debounced.length >= 2,
  });
  const rows = debounced.length >= 2 ? (results.data?.results ?? []) : [];
  useEffect(() => {
    const away = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, []);

  function go(id: string) {
    setOpen(false);
    setText("");
    setDebounced("");
    navigate(`/employees/${id}`);
  }
  function onKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setOpen(true);
      setActive((i) => Math.min(rows.length - 1, i + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (event.key === "Escape") {
      setOpen(false);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const target = rows[active] ?? (rows.length === 1 ? rows[0] : undefined);
      if (target) go(target.id);
      else if (text.trim()) {
        setOpen(false);
        navigate(`/employees?q=${encodeURIComponent(text.trim())}`);
      }
    }
  }
  const showPanel = open && debounced.length >= 2 && !results.isPending;
  return (
    <div className="people-search" ref={box}>
      <SearchField
        label={t("searchPeople")}
        placeholder={t("searchPeople")}
        value={text}
        role="combobox"
        aria-expanded={showPanel}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        onChange={(event) => {
          setText(event.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKey}
      />
      <ul
        id={listId}
        role="listbox"
        aria-label={t("searchResults")}
        hidden={!showPanel}
        className="search-results"
      >
        {rows.map((person, index) => (
          <li
            key={person.id}
            id={`${listId}-${index}`}
            role="option"
            aria-selected={index === active}
            className="search-result"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => go(person.id)}
          >
            <PersonCell
              name={person.full_name}
              seed={person.id}
              secondary={[person.job_title, person.department?.name].filter(Boolean).join(" · ")}
            />
          </li>
        ))}
        {showPanel && rows.length === 0 ? (
          <li role="presentation" className="search-empty">
            {t("searchNoMatches")}
          </li>
        ) : null}
      </ul>
    </div>
  );
}
