/** The shortcuts at the end of the top app bar of the tab screens: Messages and Announcements with
 * their unread counts (shown only where the module, feature and right allow), then the bell. */
import { router } from "expo-router";
import { Megaphone, MessageSquare, type LucideIcon } from "lucide-react-native";
import { Pressable, StyleSheet, View } from "react-native";

import { NotificationBell } from "../notifications/NotificationBell";
import { useSession } from "../SessionContext";
import { t } from "../strings";
import { fonts, touch, useTheme } from "../theme";
import { Avatar, Txt } from "../ui";
import { commAccess } from "./access";
import { useCommSummary } from "./Summary";

function Shortcut({
  icon: Icon,
  label,
  unreadLabel,
  count,
  href,
  testID,
}: {
  icon: LucideIcon;
  label: string;
  unreadLabel: string;
  count: number;
  href: string;
  testID: string;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={count > 0 ? unreadLabel : label}
      onPress={() => router.push(href as never)}
      android_ripple={{ color: theme.ripple, radius: 24 }}
      style={styles.button}
      testID={testID}
    >
      <Icon size={24} strokeWidth={1.75} color={theme.text} />
      {count > 0 ? (
        <View style={[styles.badge, { backgroundColor: theme.danger }]} testID={`${testID}-badge`}>
          <Txt
            variant="caption"
            style={{ color: theme.onPrimary, fontFamily: fonts.semibold, fontSize: 11 }}
          >
            {count > 99 ? "99+" : String(count)}
          </Txt>
        </View>
      ) : null}
    </Pressable>
  );
}

/** Messages, Announcements and the bell. */
export function TabActions() {
  const { me } = useSession();
  const access = commAccess(me);
  const summary = useCommSummary();
  return (
    <View style={styles.row}>
      {access.messages ? (
        <Shortcut
          icon={MessageSquare}
          label={t("cmShortcutMessages")}
          unreadLabel={t("cmShortcutMessagesUnread", { count: summary.messages })}
          count={summary.messages}
          href="/messages"
          testID="shortcut-messages"
        />
      ) : null}
      {access.announcements ? (
        <Shortcut
          icon={Megaphone}
          label={t("cmShortcutAnnouncements")}
          unreadLabel={t("cmShortcutAnnouncementsUnread", { count: summary.announcements })}
          count={summary.announcements}
          href="/announcements"
          testID="shortcut-announcements"
        />
      ) : null}
      <NotificationBell />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("hmAccountEntry")}
        onPress={() => router.navigate("/profile")}
        style={styles.button}
        testID="shortcut-account"
      >
        <Avatar
          name={me?.employee?.full_name || me?.user.display_name || me?.user.email || ""}
          id={me?.user.id ?? ""}
          size={32}
        />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center" },
  button: { width: touch, height: touch, alignItems: "center", justifyContent: "center" },
  badge: {
    position: "absolute",
    top: 6,
    right: 4,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
  },
});
