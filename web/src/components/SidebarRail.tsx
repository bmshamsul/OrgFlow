import {
  Banknote,
  CalendarRange,
  CheckSquare,
  ClipboardCheck,
  ClipboardList,
  Clock,
  FileBarChart,
  FileText,
  GraduationCap,
  MessageSquare,
  ReceiptText,
  Settings2,
  WalletCards,
  type LucideIcon,
} from "lucide-react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { NavLink, useLocation } from "react-router";

import { t, type MessageKey } from "../strings";

export type RailItem = {
  to: string;
  label: MessageKey;
  icon: LucideIcon;
  badge?: number;
  badgeLabel?: MessageKey;
  /** Other pages that belong to this entry. */
  also?: readonly string[];
};
export type RailGroupData = { label: MessageKey | null; items: RailItem[] };

/** The icon of each group in the collapsed menu. */
const GROUP_ICONS: Partial<Record<MessageKey, LucideIcon>> = {
  navReports: FileBarChart,
  navCommunication: MessageSquare,
  navLeave: CalendarRange,
  navAttendance: Clock,
  navPayroll: Banknote,
  navRequisitions: ClipboardList,
  navTasksProjects: CheckSquare,
  navForms: FileText,
  navFinance: WalletCards,
  navSales: ReceiptText,
  perfNav: ClipboardCheck,
  trnNav: GraduationCap,
  navAdministration: Settings2,
};

const EXACT = new Set([
  "/",
  "/leave",
  "/attendance",
  "/payroll",
  "/performance",
  "/training",
  "/requisitions",
  "/tasks",
  "/projects",
  "/forms",
  "/finance/expenses",
  "/finance/advances",
]);

/** An entry that gathers several pages is marked while any of them is open. */
export function belongsTo(item: { to: string; also?: readonly string[] }, pathname: string) {
  return (item.also ?? []).some((to) => pathname === to || pathname.startsWith(`${to}/`));
}

const CLOSE_DELAY_MS = 200;
/** A name tooltip waits a moment under the pointer; keyboard focus shows it at once. */
const TIP_DELAY_MS = 300;

function count(n: number): string {
  return n > 99 ? "99+" : String(n);
}

/** One rail entry: an icon that opens a flyout (a list of links, or just the name) beside it. */
function RailEntry({
  name,
  icon: Icon,
  active,
  badge,
  badgeText,
  items,
  single,
  closeSignal,
  onNavigate,
}: {
  name: string;
  icon: LucideIcon;
  active: boolean;
  badge: number;
  badgeText: string;
  items: RailItem[];
  /** A top-level entry: the icon is the link and the flyout only shows its name. */
  single?: RailItem;
  closeSignal: string;
  onNavigate: () => void;
}) {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(closeSignal);
  const timer = useRef<number | undefined>(undefined);
  const root = useRef<HTMLLIElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  const panelId = `rail-${id}`;

  if (seen !== closeSignal) {
    setSeen(closeSignal);
    setOpen(false);
  }

  const cancel = () => window.clearTimeout(timer.current);
  const show = (delay = 0) => {
    cancel();
    if (delay > 0) timer.current = window.setTimeout(() => setOpen(true), delay);
    else setOpen(true);
  };
  const hideSoon = () => {
    cancel();
    timer.current = window.setTimeout(() => setOpen(false), CLOSE_DELAY_MS);
  };
  useEffect(() => cancel, []);

  // Place the flyout beside the sidebar edge, level with its icon, and keep it on screen.
  useLayoutEffect(() => {
    const box = panel.current;
    const anchor = trigger.current;
    if (!open || !box || !anchor) return;
    const edge = anchor.closest(".sidebar")?.getBoundingClientRect().right ?? 0;
    const top = anchor.getBoundingClientRect().top;
    const room = window.innerHeight - box.offsetHeight - 8;
    box.style.left = `${Math.round(edge) + 8}px`;
    const tip = box.classList.contains("rail-tip");
    const lift = tip ? (anchor.getBoundingClientRect().height - box.offsetHeight) / 2 : 0;
    box.style.top = `${Math.max(8, Math.min(top + lift, room))}px`;
  }, [open]);

  // A click outside closes it (focus leaving is handled by onBlur).
  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (root.current && !root.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  function onKeyDown(event: KeyboardEvent<HTMLLIElement>) {
    if (event.key === "Escape" && open) {
      event.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
      return;
    }
    if (single || !open) return;
    const stops = [
      trigger.current,
      ...Array.from(panel.current?.querySelectorAll<HTMLElement>("a") ?? []),
    ].filter((el): el is HTMLElement => !!el);
    const at = stops.indexOf(document.activeElement as HTMLElement);
    let next = -1;
    if (event.key === "ArrowDown") next = (at + 1) % stops.length;
    else if (event.key === "ArrowUp") next = (at - 1 + stops.length) % stops.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = stops.length - 1;
    if (next >= 0) {
      event.preventDefault();
      stops[next]?.focus();
    }
  }

  const badgeNode: ReactNode =
    badge > 0 ? (
      <>
        <span className="nav-badge rail-badge" aria-hidden="true">
          {count(badge)}
        </span>
        <span className="sr-only">{badgeText}</span>
      </>
    ) : null;

  return (
    <li
      ref={root}
      className="rail-entry"
      onMouseEnter={() => show(single ? TIP_DELAY_MS : 0)}
      onMouseLeave={hideSoon}
      onFocus={() => show()}
      onBlur={(event) => {
        if (!root.current?.contains(event.relatedTarget as Node | null)) setOpen(false);
      }}
      onKeyDown={onKeyDown}
    >
      {single ? (
        <NavLink
          ref={(el) => {
            trigger.current = el;
          }}
          to={single.to}
          end={EXACT.has(single.to)}
          className={({ isActive }) =>
            `rail-button${isActive || (single && belongsTo(single, pathname)) ? " active" : ""}`
          }
          onClick={onNavigate}
        >
          <Icon size={22} aria-hidden="true" />
          <span className="sr-only">{name}</span>
          {badgeNode}
        </NavLink>
      ) : (
        <button
          ref={(el) => {
            trigger.current = el;
          }}
          type="button"
          className="rail-button"
          data-active={active || undefined}
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => show()}
        >
          <Icon size={22} aria-hidden="true" />
          <span className="sr-only">{name}</span>
          {badgeNode}
        </button>
      )}
      {single ? (
        <div ref={panel} className="rail-flyout rail-tip" hidden={!open} aria-hidden="true">
          {name}
        </div>
      ) : (
        <div
          ref={panel}
          id={panelId}
          className="rail-flyout"
          role="group"
          aria-label={name}
          hidden={!open}
        >
          <p className="rail-flyout-title" aria-hidden="true">
            {name}
          </p>
          <ul>
            {items.map((item) => (
              <li key={item.to}>
                <NavLink to={item.to} end={EXACT.has(item.to)} onClick={onNavigate}>
                  <item.icon size={20} aria-hidden="true" />
                  <span>{t(item.label)}</span>
                  {item.badge ? (
                    <>
                      <span className="nav-badge" aria-hidden="true">
                        {count(item.badge)}
                      </span>
                      <span className="sr-only">
                        {t(item.badgeLabel ?? "waitingForYou", { count: item.badge })}
                      </span>
                    </>
                  ) : null}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      )}
    </li>
  );
}

/** The collapsed menu: one icon per entry and per group, each with a flyout. */
export function SidebarRail({
  groups,
  currentGroup,
  closeSignal,
  onNavigate,
}: {
  groups: RailGroupData[];
  currentGroup: MessageKey | null | undefined;
  closeSignal: string;
  onNavigate: () => void;
}) {
  return (
    <ul className="rail">
      {groups.flatMap((group) => {
        if (group.label === null) {
          return group.items.map((item) => (
            <RailEntry
              key={item.to}
              name={t(item.label)}
              icon={item.icon}
              active={false}
              badge={item.badge ?? 0}
              badgeText={t(item.badgeLabel ?? "waitingForYou", { count: item.badge ?? 0 })}
              items={[]}
              single={item}
              closeSignal={closeSignal}
              onNavigate={onNavigate}
            />
          ));
        }
        const waiting = group.items.reduce((sum, item) => sum + (item.badge ?? 0), 0);
        return [
          <RailEntry
            key={group.label}
            name={t(group.label)}
            icon={GROUP_ICONS[group.label] ?? Settings2}
            active={group.label === currentGroup}
            badge={waiting}
            badgeText={t("navGroupWaiting", { count: waiting })}
            items={group.items}
            closeSignal={closeSignal}
            onNavigate={onNavigate}
          />,
        ];
      })}
    </ul>
  );
}
