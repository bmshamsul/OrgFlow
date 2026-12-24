/** Screen frames: the safe-area aware Screen, the top app bar, the auth frame and loading views. */
import { t } from "../strings";
import { useEffect, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  Animated,
  Image,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets, type Edge } from "react-native-safe-area-context";

import MARK from "../../assets/brand/mark-1024.png";
import WORDMARK_DARK from "../../assets/brand/wordmark-dark.png";
import WORDMARK from "../../assets/brand/wordmark.png";
import { radius, space, useTheme } from "../theme";
import { Txt } from "./text";

type ScreenProps = {
  children: ReactNode;
  /** Scroll the content (default). Pass false when the child is a list that scrolls itself. */
  scroll?: boolean;
  /** A top app bar title; also adds the top safe-area inset. */
  title?: string;
  subtitle?: string;
  /** Top inset without an app bar (screens without a header). */
  insetTop?: boolean;
  /** Centre the content vertically (auth screens). */
  centered?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  contentStyle?: StyleProp<ViewStyle>;
  /** Pinned below the app bar, outside the scrolling content (for example segment tabs). */
  header?: ReactNode;
  /** Rendered over the content, e.g. a Snackbar. */
  overlay?: ReactNode;
  /** At the end of the app bar (the notification bell on the tab screens). */
  trailing?: ReactNode;
  testID?: string;
};

export function Screen({
  children,
  scroll = true,
  title,
  subtitle,
  insetTop = false,
  centered = false,
  refreshing,
  onRefresh,
  contentStyle,
  overlay,
  header,
  trailing,
  testID,
}: ScreenProps) {
  const theme = useTheme();
  // A titled screen paints its own top inset inside the app bar (so the bar runs under the
  // status bar). Tab screens leave the bottom inset to the navigation bar.
  const edges: Edge[] = title
    ? insetTop
      ? ["bottom", "left", "right"]
      : ["left", "right"]
    : insetTop
      ? ["top", "bottom", "left", "right"]
      : ["bottom", "left", "right"];
  return (
    <SafeAreaView
      style={[styles.fill, { backgroundColor: theme.canvas }]}
      edges={edges}
      testID={testID}
    >
      {title ? <AppBar title={title} subtitle={subtitle} trailing={trailing} /> : null}
      {header ? <View style={styles.pinned}>{header}</View> : null}
      <KeyboardAvoidingView
        style={styles.fill}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        {scroll ? (
          <ScrollView
            contentContainerStyle={[styles.content, centered && styles.centered, contentStyle]}
            keyboardShouldPersistTaps="handled"
            refreshControl={
              onRefresh ? (
                <RefreshControl
                  refreshing={Boolean(refreshing)}
                  onRefresh={onRefresh}
                  colors={[theme.primary]}
                  progressBackgroundColor={theme.surface}
                />
              ) : undefined
            }
          >
            {children}
          </ScrollView>
        ) : (
          <View style={styles.fill}>{children}</View>
        )}
      </KeyboardAvoidingView>
      {overlay}
    </SafeAreaView>
  );
}

/** Top app bar for the tab screens. Detail screens use the navigator's header with the system back arrow. */
export function AppBar({
  title,
  subtitle,
  trailing,
}: {
  title: string;
  subtitle?: string;
  trailing?: ReactNode;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[
        styles.appBar,
        {
          backgroundColor: theme.surface,
          borderBottomColor: theme.border,
          paddingTop: insets.top + space.md,
        },
      ]}
    >
      <View style={styles.fill}>
        <Txt
          variant="sectionTitle"
          style={styles.appBarTitle}
          accessibilityRole="header"
          numberOfLines={2}
        >
          {title}
        </Txt>
        {subtitle ? (
          <Txt variant="secondary" tone="secondary">
            {subtitle}
          </Txt>
        ) : null}
      </View>
      {trailing}
    </View>
  );
}

/** Centered lockup on the canvas, the form on a surface sheet (connect, sign-in, password). */
export function AuthFrame({
  title,
  subtitle,
  children,
  testID,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  testID?: string;
}) {
  const theme = useTheme();
  return (
    <Screen insetTop centered contentStyle={styles.authContent} testID={testID}>
      <View style={styles.lockup} accessible accessibilityLabel="OrgFlow" accessibilityRole="image">
        <Image source={MARK} style={styles.mark} resizeMode="contain" />
        <Image
          source={theme.dark ? WORDMARK_DARK : WORDMARK}
          style={styles.wordmark}
          resizeMode="contain"
        />
      </View>
      <View style={styles.authHeading}>
        <Txt variant="display" accessibilityRole="header" style={styles.center}>
          {title}
        </Txt>
        {subtitle ? (
          <Txt variant="body" tone="secondary" style={styles.center}>
            {subtitle}
          </Txt>
        ) : null}
      </View>
      <View style={[styles.sheet, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        {children}
      </View>
    </Screen>
  );
}

/** Shown while fonts load and the stored session is restored. Uses no custom font. */
export function BrandedLoading() {
  const theme = useTheme();
  return (
    <View style={[styles.fill, styles.loading, { backgroundColor: theme.canvas }]}>
      <Image
        source={MARK}
        style={styles.markLarge}
        resizeMode="contain"
        accessibilityLabel="OrgFlow"
      />
      <ActivityIndicator color={theme.primary} accessibilityLabel={t("loading")} />
    </View>
  );
}

/** A spinner for a screen that has nothing to show yet (prefer skeleton rows for lists). */
export function Loading() {
  const theme = useTheme();
  return (
    <View style={[styles.fill, styles.loading, { backgroundColor: theme.canvas }]}>
      <ActivityIndicator size="large" color={theme.primary} accessibilityLabel={t("loading")} />
    </View>
  );
}

/** Slides a message up from the bottom edge; dismisses itself. For confirmations, not errors. */
export function Snackbar({
  message,
  onDismiss,
  testID,
}: {
  message: string;
  onDismiss: () => void;
  testID?: string;
}) {
  const theme = useTheme();
  const [progress] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!message) return undefined;
    progress.setValue(0);
    Animated.timing(progress, { toValue: 1, duration: 180, useNativeDriver: true }).start();
    const timer = setTimeout(onDismiss, 4000);
    return () => clearTimeout(timer);
  }, [message, onDismiss, progress]);
  if (!message) return null;
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.snackbar,
        {
          backgroundColor: theme.inverseSurface,
          opacity: progress,
          transform: [
            { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) },
          ],
        },
      ]}
      accessibilityLiveRegion="polite"
    >
      <Txt variant="secondary" style={{ color: theme.inverseText }} testID={testID}>
        {message}
      </Txt>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  pinned: { paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.xs },
  content: { padding: space.lg, paddingBottom: space.xxl, gap: space.md },
  centered: { flexGrow: 1, justifyContent: "center" },
  appBar: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: space.lg,
    paddingBottom: space.md,
    minHeight: 56,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  appBarTitle: { fontSize: 20, lineHeight: 26 },
  authContent: { padding: space.xl, gap: space.xl, alignItems: "stretch" },
  lockup: { alignItems: "center", gap: space.sm },
  mark: { width: 72, height: 72 },
  markLarge: { width: 96, height: 96 },
  wordmark: { width: 140, height: 34 },
  authHeading: { gap: space.xs, alignItems: "center" },
  center: { textAlign: "center" },
  sheet: {
    borderRadius: radius.card,
    borderWidth: 1,
    padding: space.xl,
    gap: space.lg,
  },
  loading: { alignItems: "center", justifyContent: "center", gap: space.lg },
  snackbar: {
    position: "absolute",
    left: space.lg,
    right: space.lg,
    bottom: space.lg,
    minHeight: 48,
    borderRadius: radius.control,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    justifyContent: "center",
    elevation: 6,
  },
});
