/** The notification list: unread ones stand out; a tap marks the notification read and opens the
 * screen it links to; "Mark all as read" clears the badge. */
import {
  notificationsList,
  notificationsRead,
  notificationsReadAll,
  type Notification,
} from "@orgflow/api-client";
import { Bell, CheckCheck, Megaphone, type LucideIcon } from "lucide-react-native";
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { call, errorText } from "../admin/api";
import { useFeed } from "../admin/paging";
import { commAccess } from "../comm/access";
import { useSession } from "../SessionContext";
import { routeForLink } from "../features";
import { relativeTime } from "../format";
import { notificationKind, panelOrder, type NotificationKind } from "../menuByNeed";
import { t, type MessageKey } from "../strings";
import { fonts, space, useTheme } from "../theme";
import {
  Button,
  EmptyState,
  ErrorText,
  ListGroup,
  Screen,
  SectionCard,
  SegmentedControl,
  SkeletonRows,
  Snackbar,
  Txt,
} from "../ui";
import { useUnread } from "./Unread";

const PAGE_SIZE = 25;

const KINDS: Record<NotificationKind, { icon: LucideIcon; label: MessageKey }> = {
  announcement: { icon: Megaphone, label: "kindAnnouncement" },
  other: { icon: Bell, label: "kindOther" },
};

function Row({ item, onPress }: { item: Notification; onPress: () => void }) {
  const theme = useTheme();
  const unread = item.read_at === null;
  const kind = KINDS[notificationKind(item.kind)];
  const KindIcon = kind.icon;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${unread ? `${t("notificationUnread")}. ` : ""}${t(kind.label)}. ${item.title}. ${item.body}`}
      onPress={onPress}
      android_ripple={{ color: theme.ripple }}
      style={[styles.row, unread && { backgroundColor: theme.primarySubtle }]}
      testID={`notification-${item.id}`}
    >
      <View
        style={[styles.dot, { backgroundColor: unread ? theme.primary : "transparent" }]}
        testID={unread ? "notification-unread" : undefined}
      />
      <View testID={`notification-icon-${notificationKind(item.kind)}-${item.id}`}>
        <KindIcon size={20} strokeWidth={1.75} color={theme.textSecondary} />
      </View>
      <View style={styles.flex}>
        <Txt variant="body" style={unread ? { fontFamily: fonts.semibold } : undefined}>
          {item.title}
        </Txt>
        {item.body ? (
          <Txt variant="secondary" tone="secondary">
            {item.body}
          </Txt>
        ) : null}
        <Txt variant="caption" tone="muted">
          <Txt variant="caption" tone="muted" testID={`notification-kind-${item.id}`}>
            {t(kind.label)}
          </Txt>
          {" · "}
          {relativeTime(item.created_at)}
        </Txt>
      </View>
    </Pressable>
  );
}

export function NotificationsScreen() {
  const [filter, setFilter] = useState("all");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const unread = useUnread();
  const { me } = useSession();
  const announcements = commAccess(me).announcements;
  const feed = useFeed<Notification, number>(async (page) => {
    const number = page ?? 1;
    const result = await call(
      notificationsList({
        query: { page: number, page_size: PAGE_SIZE, unread: filter === "unread" || undefined },
      }),
    );
    if (!result.ok) return result;
    const next = number * PAGE_SIZE < result.data.count ? number + 1 : null;
    return {
      ok: true,
      data: { rows: panelOrder(result.data.results), next, count: result.data.count },
    };
  }, filter);

  async function open(item: Notification) {
    setError("");
    if (item.read_at === null) {
      const result = await call(notificationsRead({ path: { notification_id: item.id } }));
      if (!result.ok) {
        setError(errorText(result));
        return;
      }
      unread.adjust(-1);
      feed.reload();
    }
    const route = routeForLink(item.link);
    if (route) router.push(route as never);
  }

  async function readAll() {
    setError("");
    const result = await call(notificationsReadAll());
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    unread.refresh();
    feed.reload();
    setMessage(t("allMarkedRead"));
  }

  return (
    <Screen
      testID="notifications"
      overlay={<Snackbar message={message} onDismiss={() => setMessage("")} />}
    >
      <SegmentedControl
        value={filter}
        onChange={setFilter}
        segments={[
          { key: "all", label: t("notificationsFilterAll"), testID: "notifications-all" },
          { key: "unread", label: t("notificationsFilterUnread"), testID: "notifications-unread" },
        ]}
      />
      {unread.count > 0 ? (
        <Button
          label={t("markAllRead")}
          kind="tonal"
          icon={CheckCheck}
          onPress={() => void readAll()}
          testID="notifications-read-all"
        />
      ) : null}
      <ErrorText>{error}</ErrorText>
      <SectionCard padded={false}>
        {feed.loading ? (
          <SkeletonRows count={4} />
        ) : feed.failed ? (
          <View style={styles.pad}>
            <ErrorText>{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={feed.reload} />
          </View>
        ) : feed.rows.length === 0 ? (
          <EmptyState
            icon={Bell}
            title={filter === "unread" ? t("noUnreadNotifications") : t("noNotifications")}
            testID="notifications-empty"
          />
        ) : (
          <ListGroup>
            {feed.rows.map((item) => (
              <Row key={item.id} item={item} onPress={() => void open(item)} />
            ))}
          </ListGroup>
        )}
        {feed.hasMore ? (
          <View style={styles.pad}>
            <Button
              label={t("loadMore")}
              kind="outlined"
              busy={feed.loadingMore}
              onPress={feed.more}
              testID="notifications-load-more"
            />
          </View>
        ) : null}
      </SectionCard>
      {announcements ? (
        <Button
          label={t("cmAllAnnouncements")}
          kind="outlined"
          icon={Megaphone}
          onPress={() => router.push("/announcements")}
          testID="notifications-all-announcements"
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, gap: 2 },
  pad: { padding: space.lg, gap: space.md },
  row: { flexDirection: "row", gap: space.md, padding: space.lg, alignItems: "flex-start" },
  dot: { width: 10, height: 10, borderRadius: 5, marginTop: 6 },
});
