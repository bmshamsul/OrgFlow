import { employeesList } from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import {
  Banknote,
  Blocks,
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
  History,
  IdCard,
  LayoutDashboard,
  LogOut,
  MapPin,
  Megaphone,
  MessageSquare,
  FolderOpen,
  CalendarDays,
  Menu as MenuIcon,
  Network,
  Cog,
  Receipt,
  Upload,
  WalletCards,
  Settings2,
  Share2,
  ScrollText,
  ShieldCheck,
  UserCheck,
  UserCog,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router";

import { call } from "../api";
import markImage from "../assets/brand/mark-128.png";
import wordmark from "../assets/brand/wordmark.png";
import wordmarkDark from "../assets/brand/wordmark-dark.png";
import { attendanceOn } from "../attendanceData";
import { hrOn } from "../hrData";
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
import { mayViewRuns, payrollOn } from "../payrollData";
import { approvalsAvailable, usePendingApprovals, useApprovalsAvailable } from "../leaveData";
import { can, featureOn, moduleOn } from "../permissions";
import { useSession } from "../session";
import { t, type MessageKey } from "../strings";
import { Avatar, PersonCell } from "./Avatar";
import { NotificationBell } from "./Notifications";
import { Menu, MenuItem, MenuLink, MenuSeparator } from "./Menu";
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
};
type Group = { label: MessageKey | null; items: Item[] };

export function navigation(
  me: ReturnType<typeof useSession>["me"],
  pending = 0,
  badges: { announcements?: number; messages?: number } = {},
): Group[] {
  const leave = moduleOn(me, "leave");
  const approvals = approvalsAvailable(me);
  return [
    {
      label: null,
      items: [
        { to: "/", label: "home", icon: LayoutDashboard, visible: true },
        {
          to: "/employees",
          label: "people",
          icon: Users,
          visible: moduleOn(me, "people") && can(me, "people.employee.view"),
        },
        {
          to: "/org-chart",
          label: "orgChart",
          icon: Share2,
          visible: moduleOn(me, "people") && can(me, "people.employee.view"),
        },
        {
          to: "/departments",
          label: "departments",
          icon: Network,
          visible: moduleOn(me, "organization"),
        },
        {
          to: "/branches",
          label: "branches",
          icon: MapPin,
          visible: moduleOn(me, "organization"),
        },
        {
          to: "/reports",
          label: "navReports",
          icon: FileBarChart,
          visible: mayOpenReportsHub(me),
        },
        {
          to: "/my-hr",
          label: "hrNavMine",
          icon: IdCard,
          visible: hrOn(me) && (Boolean(me?.employee) || hrOn(me, "onboarding")),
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
          label: "teamLeave",
          icon: CalendarRange,
          visible:
            leave && featureOn(me, "leave", "applications") && can(me, "leave.application.view"),
        },
        {
          to: "/leave/report",
          label: "leaveReport",
          icon: FileBarChart,
          visible: leave && featureOn(me, "leave", "reports") && can(me, "leave.report.view"),
        },
        {
          to: "/leave/settings",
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
          label: "attTeam",
          icon: UserCheck,
          visible: attendanceOn(me, "checkin") && can(me, "attendance.record.view"),
        },
        {
          to: "/attendance/report",
          label: "attReport",
          icon: ClipboardCheck,
          visible: attendanceOn(me, "reports") && can(me, "attendance.report.view"),
        },
        {
          to: "/attendance/settings",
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
          label: "payNavInputs",
          icon: ClipboardList,
          visible: payrollOn(me, "runs") && can(me, "payroll.input.manage"),
        },
        {
          to: "/payroll/imports",
          label: "payNavImports",
          icon: Upload,
          visible: payrollOn(me, "imports") && can(me, "payroll.import.manage"),
        },
        {
          to: "/payroll/runs",
          label: "payNavRuns",
          icon: Receipt,
          visible: payrollOn(me, "runs") && mayViewRuns(me),
        },
        {
          to: "/payroll/reports",
          label: "payNavReports",
          icon: FileBarChart,
          visible: payrollOn(me, "reports") && can(me, "payroll.report.view"),
        },
        {
          to: "/payroll/settings",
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
          label: "reqNavTeam",
          icon: ClipboardList,
          visible: isOn(me, "requisitions", "requests") && can(me, "requisitions.request.view"),
        },
        {
          to: "/requisitions/report",
          label: "reqNavReport",
          icon: FileBarChart,
          visible: isOn(me, "requisitions", "reports") && can(me, "requisitions.report.view"),
        },
        {
          to: "/requisitions/settings",
          label: "reqNavSettings",
          icon: Settings2,
          visible: isOn(me, "requisitions", "types") && can(me, "requisitions.type.manage"),
        },
      ],
    },
    {
      label: "navTasks",
      items: [
        {
          to: "/tasks",
          label: "tskNavMine",
          icon: ListChecks,
          visible: isOn(me, "tasks", "tasks") && can(me, "tasks.task.create"),
        },
        {
          to: "/tasks/team",
          label: "tskNavTeam",
          icon: Users,
          visible: isOn(me, "tasks", "tasks") && can(me, "tasks.task.view"),
        },
        {
          to: "/tasks/report",
          label: "tskNavReport",
          icon: FileBarChart,
          visible: isOn(me, "tasks", "reports") && can(me, "tasks.report.view"),
        },
      ],
    },
    {
      label: "navProjects",
      items: [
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
          label: "frmNavSubmissions",
          icon: ClipboardCheck,
          visible: isOn(me, "forms", "submissions") && can(me, "forms.submission.view"),
        },
        {
          to: "/forms/manage",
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
          label: "finNavTeam",
          icon: ClipboardList,
          visible: isOn(me, "finance", "expenses") && can(me, "finance.expense.view"),
        },
        {
          to: "/finance/reimbursements",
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
          label: "finNavTeamAdvances",
          icon: Users,
          visible: isOn(me, "finance", "advances") && can(me, "finance.advance.view"),
        },
        {
          to: "/finance/budgets",
          label: "finNavBudgets",
          icon: PiggyBank,
          visible: isOn(me, "finance", "budgets") && can(me, "finance.budget.view"),
        },
        {
          to: "/finance/reports",
          label: "finNavReports",
          icon: FileBarChart,
          visible: isOn(me, "finance", "reports") && can(me, "finance.report.view"),
        },
        {
          to: "/finance/settings",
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
          label: "salNavReports",
          icon: FileSpreadsheet,
          visible: mayReports(me),
        },
        {
          to: "/sales/settings",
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
    .filter((item) => (item.to === "/" ? pathname === "/" : pathname.startsWith(item.to)))
    .sort((a, b) => b.to.length - a.to.length)[0];
  const context = current ? t(current.label) : pathname.startsWith("/account") ? t("account") : "";
  const name = me?.employee?.full_name || me?.user.display_name || me?.user.email || "";

  const [seenPath, setSeenPath] = useState(pathname);
  if (seenPath !== pathname) {
    setSeenPath(pathname);
    setOpen(false);
  }
  useEffect(() => {
    if (!open) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        menuButton.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div className="shell" data-nav-open={open || undefined}>
      <a href="#main" className="skip-link">
        {t("skipToContent")}
      </a>
      <aside className="sidebar" id="sidebar">
        <div className="sidebar-brand">
          <img src={markImage} alt="" width={32} height={32} className="sidebar-mark" />
          <img src={wordmark} alt={t("appName")} className="sidebar-wordmark wordmark-light" />
          <img
            src={wordmarkDark}
            alt=""
            aria-hidden="true"
            className="sidebar-wordmark wordmark-dark"
          />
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
          {groups.map((group, index) => (
            <div key={group.label ?? "main"} className="nav-group">
              {group.label ? (
                <p className="nav-group-label" id={`nav-${group.label}`}>
                  {t(group.label)}
                </p>
              ) : null}
              <ul
                aria-labelledby={group.label ? `nav-${group.label}` : undefined}
                data-group={index}
              >
                {group.items.map((item) => (
                  <li key={item.to}>
                    <NavLink
                      to={item.to}
                      onClick={() => setOpen(false)}
                      end={
                        item.to === "/" ||
                        item.to === "/leave" ||
                        item.to === "/attendance" ||
                        item.to === "/payroll" ||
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
          ))}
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
          <span className="topbar-context">{context}</span>
          {moduleOn(me, "people") && can(me, "people.employee.view") ? <PeopleSearch /> : null}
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
            <MenuLink to="/account" icon={CircleUser}>
              {t("account")}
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
