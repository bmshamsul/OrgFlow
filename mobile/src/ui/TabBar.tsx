import {
  Building2,
  CircleUser,
  LayoutDashboard,
  Users,
  type LucideIcon,
} from "lucide-react-native";
import { Pressable, StyleSheet, View } from "react-native";
import type { BottomTabBarProps } from "expo-router/build/layouts/Tabs";

import { t, type MessageKey } from "../strings";
import { fonts, radius, space, useTheme } from "../theme";
import { Txt } from "./text";

const TABS: Record<string, { label: MessageKey; icon: LucideIcon; testID: string }> = {
  index: { label: "tabHome", icon: LayoutDashboard, testID: "section-home" },
  directory: { label: "tabPeople", icon: Users, testID: "section-directory" },
  organization: { label: "organization", icon: Building2, testID: "section-structure" },
  profile: { label: "tabMe", icon: CircleUser, testID: "section-profile" },
};

/** Material 3 navigation bar: four destinations, labels always shown, active indicator pill. */
export function NavigationBar({ state, descriptors, navigateToTab, insets }: BottomTabBarProps) {
  const theme = useTheme();
  return (
    <View
      accessibilityRole="tablist"
      style={[
        styles.bar,
        {
          backgroundColor: theme.surface,
          borderTopColor: theme.border,
          paddingBottom: Math.max(insets.bottom, space.sm),
        },
      ]}
    >
      {state.routes.map((route, index) => {
        const tab = TABS[route.name];
        if (!tab || descriptors[route.key]?.options.hidden) return null;
        const focused = state.index === index;
        const Icon = tab.icon;
        const label = t(tab.label);
        return (
          <Pressable
            key={route.key}
            accessibilityRole="tab"
            accessibilityLabel={label}
            accessibilityState={{ selected: focused }}
            onPress={() => navigateToTab(route.key)}
            testID={tab.testID}
            android_ripple={{ color: theme.ripple, borderless: true, radius: 40 }}
            style={styles.item}
          >
            <View style={[styles.pill, focused && { backgroundColor: theme.primarySubtle }]}>
              <Icon
                size={24}
                strokeWidth={focused ? 2 : 1.75}
                color={focused ? theme.primary : theme.textSecondary}
              />
            </View>
            <Txt
              variant="caption"
              tone={focused ? "primary" : "secondary"}
              numberOfLines={1}
              style={focused ? styles.activeLabel : undefined}
            >
              {label}
            </Txt>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: space.sm,
  },
  item: {
    flex: 1,
    minHeight: 56,
    alignItems: "center",
    justifyContent: "flex-start",
    gap: space.xs,
  },
  pill: {
    width: 64,
    height: 32,
    borderRadius: radius.round,
    alignItems: "center",
    justifyContent: "center",
  },
  activeLabel: { fontFamily: fonts.semibold },
});
