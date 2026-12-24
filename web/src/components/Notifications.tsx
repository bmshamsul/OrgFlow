import {
  notificationsList,
  notificationsRead,
  notificationsReadAll,
  notificationsUnreadCount,
  type Notification,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, CheckCheck, Megaphone, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";

import { call } from "../api";
import { announcementsOn } from "../commData";
import { useSession } from "../session";
import { t, type MessageKey } from "../strings";
import { RelativeTime } from "./ui";

/** A link from the server is followed only when it is a path inside this app. */
export function internalPath(link: string): string | null {
  return link.startsWith("/") && !link.startsWith("//") && !link.includes("\\") ? link : null;
}

export type NotificationKind = "announcement" | "other";

/** Announcements and every other notification share one list; only the icon and label differ. */
export function notificationKind(kind: string): NotificationKind {
  return kind.startsWith("announcements.") ? "announcement" : "other";
}

/** Panel order: unread first, read below; within each, announcements first, then the rest
 * (newest first as the server sends them). */
export function panelOrder<T extends { kind: string; read_at: string | null }>(
  rows: readonly T[],
): T[] {
  const rank = (n: T) =>
    (n.read_at === null ? 0 : 2) + (n.kind.startsWith("announcements.") ? 0 : 1);
  return rows
    .map((n, i) => ({ n, i }))
    .sort((a, b) => rank(a.n) - rank(b.n) || a.i - b.i)
    .map(({ n }) => n);
}

const KINDS: Record<NotificationKind, { icon: LucideIcon; label: MessageKey }> = {
  announcement: { icon: Megaphone, label: "kindAnnouncement" },
  other: { icon: Bell, label: "kindOther" },
};

export function useUnreadCount(enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["notifications", "unread-count"],
    queryFn: async () => (await call(notificationsUnreadCount())).count,
    refetchInterval: 60_000,
    refetchOnWindowFocus: "always",
    staleTime: 0,
  });
}

export function useNotificationActions() {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["notifications"] });
  const read = useMutation({
    mutationFn: (id: string) => call(notificationsRead({ path: { notification_id: id } })),
    onSuccess: refresh,
  });
  const readAll = useMutation({
    mutationFn: () => call(notificationsReadAll()),
    onSuccess: refresh,
  });
  return { read, readAll };
}

/**
 * Marks the person's unread notifications that point at `link` as read. Opening an announcement
 * from the menu would otherwise leave its notification counting in the bell.
 */
export async function markNotificationsReadForLink(link: string): Promise<boolean> {
  const unread = await call(notificationsList({ query: { unread: true, page_size: 100 } }));
  const ids = unread.results.filter((n) => n.link === link).map((n) => n.id);
  await Promise.all(ids.map((id) => call(notificationsRead({ path: { notification_id: id } }))));
  return ids.length > 0;
}

/** One notification: opening it marks it read and follows its link. */
export function NotificationItem({ item, onOpen }: { item: Notification; onOpen?: () => void }) {
  const navigate = useNavigate();
  const { read } = useNotificationActions();
  const target = internalPath(item.link);
  const unread = item.read_at === null;
  const kind = KINDS[notificationKind(item.kind)];
  const KindIcon = kind.icon;
  const open = () => {
    if (unread) read.mutate(item.id);
    onOpen?.();
    if (target) navigate(target);
  };
  return (
    <li className={`notification${unread ? " notification-unread" : ""}`}>
      <button type="button" className="notification-main" onClick={open}>
        <span className="notification-dot" aria-hidden="true" />
        <KindIcon size={18} aria-hidden="true" className="notification-kind" />
        <span className="notification-text">
          <span className="notification-title">
            {item.title}
            {unread ? <span className="sr-only"> ({t("unread")})</span> : null}
          </span>
          {item.body ? <span className="notification-body">{item.body}</span> : null}
          <span className="notification-time">
            <span data-testid="notification-kind">{t(kind.label)}</span>
            {" · "}
            <RelativeTime value={item.created_at} />
          </span>
        </span>
      </button>
      {unread ? (
        <button
          type="button"
          className="link-button notification-mark"
          onClick={() => read.mutate(item.id)}
        >
          {t("markRead")}
          <span className="sr-only">: {item.title}</span>
        </button>
      ) : null}
    </li>
  );
}

/** Bell in the top bar: unread count, the latest notifications, mark all read. */
export function NotificationBell() {
  const { me } = useSession();
  const announcements = announcementsOn(me);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const unread = useUnreadCount();
  const count = unread.data ?? 0;
  const latest = useQuery({
    enabled: open,
    queryKey: ["notifications", "latest"],
    queryFn: () => call(notificationsList({ query: { page_size: 8 } })),
  });
  const { readAll } = useNotificationActions();

  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const label = count > 0 ? t("notificationsUnread", { count }) : t("notifications");
  const rows = panelOrder(latest.data?.results ?? []);
  return (
    <div
      className="bell"
      ref={box}
      onBlur={(event) => {
        // Tabbing out of the bell and its panel closes the panel (the pointer case is handled above).
        const next = event.relatedTarget as Node | null;
        if (open && next && !box.current?.contains(next)) setOpen(false);
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="icon-button bell-button"
        aria-label={label}
        aria-expanded={open}
        aria-controls="notification-panel"
        onClick={() => setOpen((value) => !value)}
      >
        <Bell size={20} aria-hidden="true" />
        {count > 0 ? (
          <span className="bell-badge" aria-hidden="true">
            {count > 99 ? "99+" : count}
          </span>
        ) : null}
      </button>
      {open ? (
        <section
          id="notification-panel"
          className="bell-panel"
          aria-label={t("latestNotifications")}
        >
          <header className="bell-head">
            <h2>{t("notifications")}</h2>
            <button
              type="button"
              className="link-button"
              disabled={count === 0 || readAll.isPending}
              onClick={() => readAll.mutate()}
            >
              <CheckCheck size={14} aria-hidden="true" />
              {t("markAllRead")}
            </button>
          </header>
          {latest.isPending ? (
            <p className="muted bell-empty" role="status">
              {t("loading")}
            </p>
          ) : latest.error ? (
            <p className="field-error bell-empty" role="alert">
              {t("notificationsFailed")}
            </p>
          ) : rows.length === 0 ? (
            <p className="muted bell-empty">{t("noNotifications")}</p>
          ) : (
            <ul className="notification-list">
              {rows.map((item) => (
                <NotificationItem key={item.id} item={item} onOpen={() => setOpen(false)} />
              ))}
            </ul>
          )}
          <footer className="bell-foot">
            <Link to="/notifications" onClick={() => setOpen(false)}>
              {t("seeAllNotifications")}
            </Link>
            {announcements ? (
              <Link to="/announcements" onClick={() => setOpen(false)}>
                {t("cmAllAnnouncements")}
              </Link>
            ) : null}
          </footer>
        </section>
      ) : null}
    </div>
  );
}
