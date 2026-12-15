import { notificationsList } from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { Bell, BellRing, CheckCheck } from "lucide-react";
import { useState } from "react";

import { call } from "../api";
import { useSession } from "../session";
import { NotificationItem, useNotificationActions } from "../components/Notifications";
import {
  Button,
  EmptyState,
  ErrorBanner,
  Loading,
  Page,
  Pager,
  SectionCard,
  Segmented,
} from "../components/ui";
import { t } from "../strings";

const PAGE_SIZE = 20;

/** Whether push is on for the organization (the notifications.push feature). Push goes to the
 * phone app only; the web has no push. */
function PushStatus() {
  const { me } = useSession();
  const on = Boolean(
    me?.modules.find((m) => m.key === "notifications")?.features.includes("notifications.push"),
  );
  const title = me?.organization?.push_preview === "title";
  return (
    <SectionCard title={t("pushTitle")} className="push-status">
      <p className="push-status-line" data-testid="push-status">
        <BellRing size={18} aria-hidden="true" />
        <span>{on ? t("pushOn") : t("pushOff")}</span>
      </p>
      {on ? (
        <p className="muted" data-testid="push-preview-note">
          {title ? t("pushOnTitle") : t("pushOnMinimal")} {t("pushNoWeb")}
        </p>
      ) : null}
    </SectionCard>
  );
}

export function NotificationsPage() {
  const [filter, setFilter] = useState("all");
  const [page, setPage] = useState(1);
  const { readAll } = useNotificationActions();
  const list = useQuery({
    queryKey: ["notifications", "page", { filter, page }],
    queryFn: () =>
      call(
        notificationsList({
          query: { page, page_size: PAGE_SIZE, unread: filter === "unread" || undefined },
        }),
      ),
  });
  const rows = list.data?.results ?? [];
  return (
    <Page
      title={t("notifications")}
      description={t("notificationsDescription")}
      actions={
        <Button icon={CheckCheck} onClick={() => readAll.mutate()} busy={readAll.isPending}>
          {t("markAllRead")}
        </Button>
      }
    >
      <PushStatus />
      <ErrorBanner error={list.error ?? readAll.error} />
      <Segmented
        label={t("notificationFilter")}
        name="notification-filter"
        value={filter}
        onChange={(value) => {
          setFilter(value);
          setPage(1);
        }}
        options={[
          { value: "all", label: t("filterAll") },
          { value: "unread", label: t("unread") },
        ]}
      />
      <SectionCard flush>
        {list.isPending ? (
          <Loading />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={Bell}
            title={filter === "unread" ? t("noUnreadNotifications") : t("noNotifications")}
            body={t("noNotificationsBody")}
          />
        ) : (
          <ul className="notification-list notification-list-page">
            {rows.map((item) => (
              <NotificationItem key={item.id} item={item} />
            ))}
          </ul>
        )}
        {list.data && list.data.count > PAGE_SIZE ? (
          <Pager page={page} pageSize={PAGE_SIZE} count={list.data.count} onPage={setPage} />
        ) : null}
      </SectionCard>
    </Page>
  );
}
