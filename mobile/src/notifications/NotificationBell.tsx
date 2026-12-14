/** The bell with an unread badge, at the end of the top app bar of the tab screens. */
import { Bell } from "lucide-react-native";
import { router } from "expo-router";
import { Pressable, StyleSheet, View } from "react-native";

import { notificationsOn } from "../features";
import { useSession } from "../SessionContext";
import { t } from "../strings";
import { fonts, touch, useTheme } from "../theme";
import { Txt } from "../ui";
import { useUnread } from "./Unread";

export function NotificationBell() {
  const { me } = useSession();
  const theme = useTheme();
  const { count } = useUnread();
  if (!notificationsOn(me)) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        count > 0 ? t("notificationsBellUnread", { count }) : t("notificationsBell")
      }
      onPress={() => router.push("/notifications")}
      android_ripple={{ color: theme.ripple, radius: 24 }}
      style={styles.button}
      testID="notification-bell"
    >
      <Bell size={24} strokeWidth={1.75} color={theme.text} />
      {count > 0 ? (
        <View style={[styles.badge, { backgroundColor: theme.danger }]} testID="notification-badge">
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

const styles = StyleSheet.create({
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
