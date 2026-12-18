/** Display components: avatars, person rows, cards, list rows, chips, pills, empty and loading states. */
import type { LucideIcon } from "lucide-react-native";
import { ChevronRight, CircleAlert } from "lucide-react-native";
import { Children, Fragment, useEffect, useState, type ReactNode } from "react";
import { AccessibilityInfo, Animated, Pressable, StyleSheet, View } from "react-native";

import { fonts, initialsOf, radius, space, tintFor, touch, useTheme } from "../theme";
import { Button } from "./controls";
import { Txt } from "./text";

export type AvatarSize = 24 | 32 | 40 | 56 | 80;

/** Initials on a tint chosen by a stable hash of the id; never an empty grey circle. */
export function Avatar({ name, id, size = 40 }: { name: string; id: string; size?: AvatarSize }) {
  const theme = useTheme();
  const tint = theme.avatars[tintFor(id)];
  return (
    <View
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={[
        styles.avatar,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: tint.bg },
      ]}
    >
      <Txt
        allowFontScaling={false}
        style={{
          color: tint.fg,
          fontFamily: fonts.semibold,
          fontSize: Math.round(size * 0.38),
          lineHeight: Math.round(size * 0.5),
        }}
      >
        {initialsOf(name)}
      </Txt>
    </View>
  );
}

/** Overlapping avatars with a "+N" tail. */
export function AvatarStack({
  people,
  max = 5,
}: {
  people: { id: string; name: string }[];
  max?: number;
}) {
  const theme = useTheme();
  const shown = people.slice(0, max);
  const extra = people.length - shown.length;
  return (
    <View style={styles.stack}>
      {shown.map((person, index) => (
        <View
          key={person.id}
          style={[
            styles.ring,
            { borderColor: theme.surface, backgroundColor: theme.surface },
            index > 0 && { marginLeft: -10 },
          ]}
        >
          <Avatar name={person.name} id={person.id} size={40} />
        </View>
      ))}
      {extra > 0 ? (
        <View
          style={[
            styles.ring,
            styles.more,
            { borderColor: theme.surface, backgroundColor: theme.surfaceMuted, marginLeft: -10 },
          ]}
        >
          <Txt variant="caption" tone="secondary">{`+${extra}`}</Txt>
        </View>
      ) : null}
    </View>
  );
}

/** A person: avatar, name, secondary line, chevron. */
export function PersonRow({
  id,
  name,
  detail,
  onPress,
  testID,
  accessibilityLabel,
}: {
  id: string;
  name: string;
  detail?: string;
  onPress?: () => void;
  testID?: string;
  accessibilityLabel?: string;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? (detail ? `${name}, ${detail}` : name)}
      onPress={onPress}
      testID={testID}
      android_ripple={{ color: theme.ripple }}
      style={styles.personRow}
    >
      <Avatar name={name} id={id} size={40} />
      <View style={styles.flex}>
        <Txt variant="cardTitle" numberOfLines={1}>
          {name}
        </Txt>
        {detail ? (
          <Txt variant="secondary" tone="secondary" numberOfLines={1}>
            {detail}
          </Txt>
        ) : null}
      </View>
      <ChevronRight size={20} strokeWidth={1.75} color={theme.textMuted} />
    </Pressable>
  );
}

export function StatusPill({
  label,
  tone = "success",
}: {
  label: string;
  tone?: "success" | "neutral" | "warning" | "danger" | "info";
}) {
  const theme = useTheme();
  const colors = {
    success: { bg: theme.successSubtle, fg: theme.success },
    warning: { bg: theme.warningSubtle, fg: theme.warning },
    danger: { bg: theme.dangerSubtle, fg: theme.danger },
    info: { bg: theme.primarySubtle, fg: theme.primary },
    neutral: { bg: theme.surfaceMuted, fg: theme.textSecondary },
  }[tone];
  return (
    <View style={[styles.pill, { backgroundColor: colors.bg }]}>
      <View style={[styles.dot, { backgroundColor: colors.fg }]} />
      <Txt variant="caption" style={{ color: colors.fg }}>
        {label}
      </Txt>
    </View>
  );
}

/** A quiet chip for a department, branch or role. */
export function Chip({ label, icon: Icon }: { label: string; icon?: LucideIcon }) {
  const theme = useTheme();
  return (
    <View style={[styles.chip, { backgroundColor: theme.surfaceMuted }]}>
      {Icon ? <Icon size={14} strokeWidth={1.75} color={theme.textSecondary} /> : null}
      <Txt variant="caption" tone="secondary" style={styles.chipText}>
        {label}
      </Txt>
    </View>
  );
}

/** White surface, 12 radius; cards are never nested. */
export function SectionCard({
  title,
  action,
  children,
  padded = true,
  testID,
}: {
  title?: string;
  action?: { label: string; onPress: () => void; testID?: string };
  children: ReactNode;
  padded?: boolean;
  testID?: string;
}) {
  const theme = useTheme();
  return (
    <View
      testID={testID}
      style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
    >
      {title ? (
        <View
          style={[
            styles.cardHeader,
            !padded && {
              borderBottomWidth: StyleSheet.hairlineWidth,
              borderBottomColor: theme.border,
            },
          ]}
        >
          <Txt variant="cardTitle" accessibilityRole="header" style={styles.flex}>
            {title}
          </Txt>
          {action ? (
            <Button
              label={action.label}
              onPress={action.onPress}
              kind="text"
              fullWidth={false}
              testID={action.testID}
            />
          ) : null}
        </View>
      ) : null}
      <View style={padded ? styles.cardBody : undefined}>{children}</View>
    </View>
  );
}

/** Rows separated by dividers inside a SectionCard. */
export function ListGroup({ children }: { children: ReactNode }) {
  const theme = useTheme();
  const items = Children.toArray(children).filter(Boolean);
  return (
    <View>
      {items.map((child, index) => (
        <Fragment key={index}>
          {index > 0 ? <View style={[styles.divider, { backgroundColor: theme.border }]} /> : null}
          {child}
        </Fragment>
      ))}
    </View>
  );
}

/** A row with a leading Lucide icon. With ``value`` it is a detail row (label above value);
 * without, it is an action row. Rows with ``onPress`` are pressable. */
export function ListRow({
  icon: Icon,
  title,
  value,
  subtitle,
  onPress,
  chevron = Boolean(onPress),
  danger = false,
  trailing,
  testID,
  showEmptyValue = false,
  expanded,
}: {
  icon?: LucideIcon;
  title: string;
  value?: string | null;
  subtitle?: string;
  onPress?: () => void;
  chevron?: boolean;
  danger?: boolean;
  trailing?: ReactNode;
  testID?: string;
  showEmptyValue?: boolean;
  /** For a row that opens or closes a list below it: announces the state. */
  expanded?: boolean;
}) {
  const theme = useTheme();
  const detail = value !== undefined || showEmptyValue;
  const iconColor = danger ? theme.danger : theme.textMuted;
  const content = (
    <>
      {Icon ? <Icon size={20} strokeWidth={1.75} color={iconColor} /> : null}
      <View style={styles.flex}>
        {detail ? (
          <>
            <Txt variant="caption" tone="muted">
              {title}
            </Txt>
            <Txt variant="body" selectable>
              {value || "—"}
            </Txt>
          </>
        ) : (
          <>
            <Txt variant="body" tone={danger ? "danger" : "text"} style={styles.rowTitle}>
              {title}
            </Txt>
            {subtitle ? (
              <Txt variant="secondary" tone="secondary">
                {subtitle}
              </Txt>
            ) : null}
          </>
        )}
      </View>
      {trailing}
      {chevron ? <ChevronRight size={20} strokeWidth={1.75} color={theme.textMuted} /> : null}
    </>
  );
  if (onPress) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={detail ? `${title}: ${value || "—"}` : title}
        accessibilityState={expanded === undefined ? undefined : { expanded }}
        onPress={onPress}
        testID={testID}
        android_ripple={{ color: theme.ripple }}
        style={styles.listRow}
      >
        {content}
      </Pressable>
    );
  }
  return (
    <View
      style={styles.listRow}
      testID={testID}
      accessible={detail}
      accessibilityLabel={detail ? `${title}: ${value || "—"}` : undefined}
    >
      {content}
    </View>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  body,
  action,
  testID,
}: {
  icon: LucideIcon;
  title: string;
  body?: string;
  action?: { label: string; onPress: () => void };
  testID?: string;
}) {
  const theme = useTheme();
  return (
    <View
      style={styles.empty}
      testID={testID}
      accessible
      accessibilityLabel={`${title}. ${body ?? ""}`}
    >
      <View style={[styles.emptyIcon, { backgroundColor: theme.primarySubtle }]}>
        <Icon size={24} strokeWidth={1.75} color={theme.primary} />
      </View>
      <Txt variant="sectionTitle" style={styles.centerText}>
        {title}
      </Txt>
      {body ? (
        <Txt variant="body" tone="secondary" style={styles.centerText}>
          {body}
        </Txt>
      ) : null}
      {action ? <Button label={action.label} onPress={action.onPress} fullWidth={false} /> : null}
    </View>
  );
}

/** A tinted notice inside a form: errors and neutral information. */
export function Notice({
  children,
  tone = "info",
  testID,
  icon: Icon = CircleAlert,
}: {
  children: ReactNode;
  tone?: "info" | "danger";
  testID?: string;
  icon?: LucideIcon;
}) {
  const theme = useTheme();
  const colors =
    tone === "danger"
      ? { bg: theme.dangerSubtle, fg: theme.danger }
      : { bg: theme.primarySubtle, fg: theme.primary };
  return (
    <View
      style={[styles.notice, { backgroundColor: colors.bg }]}
      accessibilityRole={tone === "danger" ? "alert" : undefined}
      accessibilityLiveRegion="polite"
    >
      <Icon size={20} strokeWidth={1.75} color={colors.fg} />
      <Txt variant="secondary" style={[styles.flex, { color: theme.text }]} testID={testID}>
        {children}
      </Txt>
    </View>
  );
}

export function ErrorText({
  children,
  testID = "error",
}: {
  children: ReactNode;
  testID?: string;
}) {
  if (!children) return null;
  return (
    <Notice tone="danger" testID={testID}>
      {children}
    </Notice>
  );
}

/** A pulsing placeholder block (1.4 s); static when the system asks for reduced motion. */
export function Skeleton({
  width,
  height,
  round = false,
}: {
  width?: number | `${number}%`;
  height: number;
  round?: boolean;
}) {
  const theme = useTheme();
  const [opacity] = useState(() => new Animated.Value(1));
  useEffect(() => {
    let loop: Animated.CompositeAnimation | undefined;
    let cancelled = false;
    void AccessibilityInfo.isReduceMotionEnabled().then((reduced) => {
      if (cancelled || reduced) return;
      loop = Animated.loop(
        Animated.sequence([
          Animated.timing(opacity, { toValue: 0.45, duration: 700, useNativeDriver: true }),
          Animated.timing(opacity, { toValue: 1, duration: 700, useNativeDriver: true }),
        ]),
      );
      loop.start();
    });
    return () => {
      cancelled = true;
      loop?.stop();
    };
  }, [opacity]);
  return (
    <Animated.View
      style={{
        width: width ?? "100%",
        height,
        opacity,
        borderRadius: round ? height / 2 : 6,
        backgroundColor: theme.surfaceMuted,
        borderWidth: theme.dark ? 1 : 0,
        borderColor: theme.border,
      }}
    />
  );
}

export function SkeletonRows({
  count = 6,
  testID = "loading",
}: {
  count?: number;
  testID?: string;
}) {
  return (
    <View testID={testID} accessible accessibilityLabel="Loading" accessibilityLiveRegion="polite">
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={styles.personRow}>
          <Skeleton width={40} height={40} round />
          <View style={[styles.flex, { gap: 8 }]}>
            <Skeleton width="55%" height={14} />
            <Skeleton width="80%" height={12} />
          </View>
        </View>
      ))}
    </View>
  );
}

/** The head of a detail page: an icon tile, the name, a secondary line and optional chips. */
export function PageHeader({
  icon: Icon,
  title,
  subtitle,
  children,
  testID,
}: {
  icon: LucideIcon;
  title: string;
  subtitle?: string;
  children?: ReactNode;
  testID?: string;
}) {
  const theme = useTheme();
  return (
    <View style={styles.pageHeader} testID={testID}>
      <View style={[styles.headerTile, { backgroundColor: theme.primarySubtle }]}>
        <Icon size={24} strokeWidth={1.75} color={theme.primary} />
      </View>
      <View style={styles.flex}>
        <Txt variant="pageTitle" accessibilityRole="header" numberOfLines={3}>
          {title}
        </Txt>
        {subtitle ? (
          <Txt variant="secondary" tone="secondary">
            {subtitle}
          </Txt>
        ) : null}
        {children ? <View style={styles.headerChips}>{children}</View> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  avatar: { alignItems: "center", justifyContent: "center" },
  stack: { flexDirection: "row", alignItems: "center" },
  ring: { borderWidth: 2, borderRadius: 24 },
  more: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  personRow: {
    minHeight: 64,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    alignSelf: "flex-start",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.round,
  },
  dot: { width: 6, height: 6, borderRadius: 3 },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.round,
  },
  chipText: { fontSize: 13 },
  card: { borderRadius: radius.card, borderWidth: 1, overflow: "hidden" },
  cardHeader: {
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: space.lg,
    paddingRight: space.sm,
    minHeight: touch,
  },
  cardBody: { padding: space.lg, paddingTop: space.xs },
  divider: { height: StyleSheet.hairlineWidth },
  listRow: {
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  rowTitle: { fontFamily: fonts.medium },
  empty: {
    alignItems: "center",
    gap: space.md,
    paddingHorizontal: space.x3,
    paddingVertical: space.x4,
  },
  emptyIcon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  centerText: { textAlign: "center" },
  pageHeader: {
    flexDirection: "row",
    gap: space.md,
    alignItems: "flex-start",
    paddingVertical: space.xs,
  },
  headerTile: {
    width: 48,
    height: 48,
    borderRadius: radius.card,
    alignItems: "center",
    justifyContent: "center",
  },
  headerChips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm, marginTop: space.sm },
  notice: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.md,
    padding: space.md,
    borderRadius: radius.control,
  },
});
