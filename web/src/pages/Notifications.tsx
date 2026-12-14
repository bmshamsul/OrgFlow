import { notificationsList } from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { Bell, CheckCheck } from "lucide-react";
import { useState } from "react";

import { call } from "../api";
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
