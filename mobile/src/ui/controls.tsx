/** Material 3 controls themed with the OrgFlow palette: buttons, text fields, search, segmented control. */
import type { LucideIcon } from "lucide-react-native";
import { ChevronDown, Eye, EyeOff, Search, X } from "lucide-react-native";
import { createContext, useContext, useEffect, useRef, useState, type ComponentRef } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  AccessibilityInfo,
  View,
  type TextInputProps,
} from "react-native";

import { t } from "../strings";
import { fonts, radius, space, touch, useTheme } from "../theme";
import { Txt } from "./text";

/** The label of a field. A required field shows a red asterisk beside it (the field itself says
 * "required" to a screen reader through its hint). */
export function FieldLabel({ label, required = false }: { label: string; required?: boolean }) {
  const theme = useTheme();
  return (
    <View style={styles.labelRow}>
      <Txt variant="label" tone="secondary">
        {label}
      </Txt>
      {required ? (
        <Txt variant="label" style={{ color: theme.danger }} accessibilityElementsHidden>
          *
        </Txt>
      ) : null}
    </View>
  );
}

export type ButtonKind = "filled" | "tonal" | "outlined" | "text" | "danger";

export function Button({
  label,
  onPress,
  disabled = false,
  busy = false,
  kind = "filled",
  icon: Icon,
  testID,
  fullWidth = true,
  missing = null,
}: {
  label: string;
  onPress: () => void;
  /** What is still missing ("Enter a name."). The button stays enabled; pressing it says so. */
  missing?: string | null;
  disabled?: boolean;
  busy?: boolean;
  kind?: ButtonKind;
  icon?: LucideIcon;
  testID?: string;
  fullWidth?: boolean;
}) {
  const theme = useTheme();
  const inactive = disabled || busy;
  const [asked, setAsked] = useState(false);
  const showMissing = Boolean(missing) && asked;
  const palette = {
    filled: { bg: theme.primary, fg: theme.onPrimary, border: theme.primary },
    tonal: { bg: theme.primarySubtle, fg: theme.primary, border: theme.primarySubtle },
    outlined: { bg: "transparent", fg: theme.primary, border: theme.borderStrong },
    text: { bg: "transparent", fg: theme.primary, border: "transparent" },
    danger: { bg: "transparent", fg: theme.danger, border: theme.borderStrong },
  }[kind];
  const disabledStyle =
    disabled && !busy
      ? kind === "filled" || kind === "tonal"
        ? { backgroundColor: theme.surfaceMuted, borderColor: theme.surfaceMuted }
        : { borderColor: theme.border }
      : null;
  const fg = disabled && !busy ? theme.textMuted : palette.fg;
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled: inactive, busy }}
        disabled={inactive}
        onPress={() => {
          if (missing) {
            setAsked(true);
            AccessibilityInfo.announceForAccessibility(missing);
            return;
          }
          onPress();
        }}
        testID={testID}
        android_ripple={{ color: theme.ripple }}
        style={({ pressed }) => [
          styles.button,
          { backgroundColor: palette.bg, borderColor: palette.border },
          kind === "filled" && pressed && { backgroundColor: theme.primaryPressed },
          kind !== "filled" && pressed && { backgroundColor: theme.primarySubtle },
          !fullWidth && styles.inline,
          disabledStyle,
        ]}
      >
        {busy ? <ActivityIndicator size="small" color={fg} /> : null}
        {!busy && Icon ? <Icon size={20} strokeWidth={1.75} color={fg} /> : null}
        <Txt variant="label" style={{ color: fg, fontSize: 15 }} numberOfLines={2}>
          {label}
        </Txt>
      </Pressable>
      {showMissing ? (
        <Txt
          variant="caption"
          style={{ color: theme.danger }}
          accessibilityLiveRegion="polite"
          testID={testID ? `${testID}-missing` : "missing"}
        >
          {missing}
        </Txt>
      ) : null}
    </>
  );
}

/** A form sheet provides this so any edit in a field inside it marks the sheet "dirty". */
export const DirtyContext = createContext<(() => void) | null>(null);

/** Calls the nearest form's "something was edited" mark; does nothing outside a form. */
export function useMarkDirty(): () => void {
  const mark = useContext(DirtyContext);
  return () => mark?.();
}

/**
 * Only the first field (in tree order) that gets an error in one render pass takes focus; the rest
 * stay quiet. Reset on the next tick so a later failed submit starts over.
 */
let focusClaimed = false;

export function TextField({
  label,
  error,
  errorTestID,
  helper,
  secureTextEntry,
  required = false,
  inputRef,
  ...input
}: {
  label: string;
  error?: string;
  errorTestID?: string;
  helper?: string;
  required?: boolean;
  /** Lets a form move focus to this field (sign-in: Next on the email field). */
  inputRef?: { current: ComponentRef<typeof TextInput> | null };
} & TextInputProps) {
  const theme = useTheme();
  const [focused, setFocused] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const hidden = Boolean(secureTextEntry) && !revealed;
  const field = useRef<ComponentRef<typeof TextInput>>(null);
  const markDirty = useContext(DirtyContext);
  // After a failed submit the first field with an error takes focus and the error is read aloud.
  useEffect(() => {
    if (!error) return;
    if (focusClaimed) return;
    focusClaimed = true;
    setTimeout(() => {
      focusClaimed = false;
    }, 0);
    field.current?.focus();
    AccessibilityInfo.announceForAccessibility(`${label}. ${error}`);
  }, [error, label]);
  const borderColor = error ? theme.danger : focused ? theme.primary : theme.borderStrong;
  return (
    <View style={styles.field}>
      <FieldLabel label={label} required={required} />
      <View
        style={[
          styles.inputBox,
          { borderColor, backgroundColor: theme.surface },
          focused && styles.inputFocused,
        ]}
      >
        <TextInput
          accessibilityLabel={label}
          accessibilityHint={required ? t("requiredWord") : undefined}
          placeholderTextColor={theme.textMuted}
          autoCorrect={false}
          spellCheck={false}
          autoComplete={secureTextEntry ? undefined : "off"}
          autoCapitalize={
            input.keyboardType === "email-address" || input.keyboardType === "url"
              ? "none"
              : undefined
          }
          selectionColor={theme.primary}
          cursorColor={theme.primary}
          {...input}
          ref={(node) => {
            field.current = node;
            if (inputRef) inputRef.current = node;
          }}
          accessibilityState={{ ...(error ? { invalid: true } : null) } as never}
          onChangeText={(text) => {
            markDirty?.();
            input.onChangeText?.(text);
          }}
          secureTextEntry={hidden}
          onFocus={(e) => {
            setFocused(true);
            input.onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            input.onBlur?.(e);
          }}
          style={[styles.input, { color: theme.text }]}
        />
        {secureTextEntry ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={revealed ? t("hidePassword") : t("showPassword")}
            onPress={() => setRevealed((v) => !v)}
            hitSlop={4}
            style={styles.iconButton}
          >
            {revealed ? (
              <EyeOff size={20} strokeWidth={1.75} color={theme.textMuted} />
            ) : (
              <Eye size={20} strokeWidth={1.75} color={theme.textMuted} />
            )}
          </Pressable>
        ) : null}
      </View>
      {error ? (
        <Txt
          variant="secondary"
          tone="danger"
          accessibilityLiveRegion="polite"
          testID={errorTestID}
        >
          {error}
        </Txt>
      ) : helper ? (
        <Txt variant="secondary" tone="muted">
          {helper}
        </Txt>
      ) : null}
    </View>
  );
}

export function SearchField({
  value,
  onChangeText,
  placeholder,
  testID,
}: {
  value: string;
  onChangeText: (text: string) => void;
  placeholder: string;
  testID?: string;
}) {
  const theme = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <View
      style={[
        styles.search,
        {
          backgroundColor: theme.surface,
          borderColor: focused ? theme.primary : theme.borderStrong,
        },
        focused && styles.inputFocused,
      ]}
    >
      <Search size={20} strokeWidth={1.75} color={theme.textMuted} />
      <TextInput
        accessibilityLabel={placeholder}
        placeholder={placeholder}
        placeholderTextColor={theme.textMuted}
        value={value}
        onChangeText={onChangeText}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        selectionColor={theme.primary}
        cursorColor={theme.primary}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={[styles.searchInput, { color: theme.text }]}
        testID={testID}
      />
      {value ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("clearSearch")}
          onPress={() => onChangeText("")}
          style={styles.iconButton}
        >
          <X size={20} strokeWidth={1.75} color={theme.textMuted} />
        </Pressable>
      ) : null}
    </View>
  );
}

export type Segment = { key: string; label: string; testID?: string };

export function SegmentedControl({
  segments,
  value,
  onChange,
}: {
  segments: Segment[];
  value: string;
  onChange: (key: string) => void;
}) {
  const theme = useTheme();
  const markDirty = useMarkDirty();
  return (
    <View
      accessibilityRole="tablist"
      style={[styles.segments, { borderColor: theme.border, backgroundColor: theme.surface }]}
    >
      {segments.map((segment, index) => {
        const selected = segment.key === value;
        return (
          <Pressable
            key={segment.key}
            accessibilityRole="tab"
            accessibilityLabel={segment.label}
            accessibilityState={{ selected }}
            onPress={() => {
              if (segment.key !== value) markDirty();
              onChange(segment.key);
            }}
            testID={segment.testID}
            android_ripple={{ color: theme.ripple }}
            style={[
              styles.segment,
              index > 0 && {
                borderLeftWidth: StyleSheet.hairlineWidth,
                borderLeftColor: theme.border,
              },
              selected && { backgroundColor: theme.primarySubtle },
            ]}
          >
            <Txt variant="label" tone={selected ? "primary" : "secondary"} numberOfLines={1}>
              {segment.label}
            </Txt>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Underlined tabs inside a screen (profile Job and Contact), the BambooHR mobile pattern. Up to
 * four tabs share the width; more scroll sideways. */
export function TabsBar({
  tabs,
  value,
  onChange,
}: {
  tabs: Segment[];
  value: string;
  onChange: (key: string) => void;
}) {
  const theme = useTheme();
  const scrolls = tabs.length > 4;
  const items = tabs.map((tab) => {
    const selected = tab.key === value;
    return (
      <Pressable
        key={tab.key}
        accessibilityRole="tab"
        accessibilityLabel={tab.label}
        accessibilityState={{ selected }}
        onPress={() => onChange(tab.key)}
        testID={tab.testID}
        android_ripple={{ color: theme.ripple }}
        style={[
          styles.tab,
          scrolls && styles.tabScrolling,
          { borderBottomColor: selected ? theme.primary : "transparent" },
        ]}
      >
        <Txt variant="label" tone={selected ? "primary" : "secondary"} numberOfLines={1}>
          {tab.label}
        </Txt>
      </Pressable>
    );
  });
  if (scrolls)
    return (
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        accessibilityRole="tablist"
        style={[styles.tabsScroll, { borderBottomColor: theme.border }]}
        contentContainerStyle={styles.tabsScrollContent}
      >
        {items}
      </ScrollView>
    );
  return (
    <View accessibilityRole="tablist" style={[styles.tabsBar, { borderBottomColor: theme.border }]}>
      {items}
    </View>
  );
}

/** A filter that opens a picker: the label alone when unset, the chosen name when set. */
/** The chip is 40dp tall; 6dp above and below makes the touch area 52dp (at least 44dp). */
export const FILTER_CHIP_HIT_SLOP = { top: 6, bottom: 6 } as const;

export function FilterChip({
  label,
  value,
  onPress,
  testID,
}: {
  label: string;
  value?: string | null;
  onPress: () => void;
  testID?: string;
}) {
  const theme = useTheme();
  const active = Boolean(value);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={active ? `${label}: ${value}` : label}
      onPress={onPress}
      testID={testID}
      hitSlop={FILTER_CHIP_HIT_SLOP}
      android_ripple={{ color: theme.ripple }}
      style={[
        styles.filterChip,
        {
          backgroundColor: active ? theme.primarySubtle : theme.surface,
          borderColor: active ? theme.primary : theme.borderStrong,
        },
      ]}
    >
      <Txt
        variant="label"
        tone={active ? "primary" : "secondary"}
        numberOfLines={1}
        style={styles.filterText}
      >
        {active ? value : label}
      </Txt>
      <ChevronDown size={16} strokeWidth={1.75} color={active ? theme.primary : theme.textMuted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  labelRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  button: {
    minHeight: touch,
    borderRadius: radius.control,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "row",
    gap: space.sm,
    paddingHorizontal: space.xl,
    paddingVertical: space.sm,
    overflow: "hidden",
  },
  inline: { alignSelf: "flex-start" },
  field: { gap: 6 },
  inputBox: {
    minHeight: 52,
    borderWidth: 1,
    borderRadius: radius.control,
    flexDirection: "row",
    alignItems: "center",
  },
  inputFocused: { borderWidth: 2 },
  input: {
    flex: 1,
    fontFamily: fonts.regular,
    fontSize: 16,
    paddingHorizontal: 14,
    paddingVertical: space.md,
  },
  iconButton: { width: touch, height: touch, alignItems: "center", justifyContent: "center" },
  search: {
    minHeight: 48,
    borderWidth: 1,
    borderRadius: radius.control,
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 14,
    gap: space.sm,
  },
  searchInput: {
    flex: 1,
    fontFamily: fonts.regular,
    fontSize: 16,
    paddingVertical: space.md,
  },
  segments: {
    flexDirection: "row",
    borderWidth: 1,
    borderRadius: radius.card,
    overflow: "hidden",
  },
  tabsBar: { flexDirection: "row", borderBottomWidth: StyleSheet.hairlineWidth },
  tabsScroll: { flexGrow: 0, borderBottomWidth: StyleSheet.hairlineWidth },
  tabsScrollContent: { flexGrow: 1 },
  tabScrolling: { flex: 0, paddingHorizontal: space.lg },
  tab: {
    flex: 1,
    minHeight: touch,
    alignItems: "center",
    justifyContent: "center",
    borderBottomWidth: 2,
    paddingHorizontal: space.sm,
  },
  filterChip: {
    minHeight: 40,
    maxWidth: 200,
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    paddingLeft: space.md,
    paddingRight: space.sm,
    borderWidth: 1,
    borderRadius: radius.round,
  },
  filterText: { flexShrink: 1 },
  segment: {
    flex: 1,
    minHeight: touch,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.xs,
    paddingHorizontal: space.sm,
  },
});
