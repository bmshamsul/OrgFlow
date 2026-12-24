/** A searchable choice list in a bottom sheet. Fixed data is chosen, never typed (DESIGN.md UX
 * rule 1); lists longer than seven options get a search field (rule 2). */
import { Check, Plus, X } from "lucide-react-native";
import { useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Modal, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { t } from "../strings";
import { radius, space, touch, useTheme } from "../theme";
import { SearchField, useMarkDirty } from "./controls";
import { Txt } from "./text";

export type PickerOption = {
  key: string;
  label: string;
  detail?: string;
  /** Shown but cannot be chosen (the reason is in ``detail``). */
  disabled?: boolean;
  /** A heading shown above the first option of each run with the same group. */
  group?: string;
};

/** Rows drawn at once. */
const MAX_ROWS = 50;
const SEARCH_THRESHOLD = 7;

type PickerProps = {
  visible: boolean;
  title: string;
  options: PickerOption[];
  /** The chosen option's key, or null when nothing is chosen. */
  selected: string | null;
  /** Called with the chosen key, or null for the "clear" row. */
  onSelect: (key: string | null) => void;
  onClose: () => void;
  /** Text of the row that clears the choice (for example "All departments"); omit for required choices. */
  clearLabel?: string;
  searchPlaceholder?: string;
  /** Always show the search field (default: only above seven options). */
  searchable?: boolean;
  /** The list is filtered by the caller (a server search): no local filtering, and the caller is
   * told about every change of the search text. */
  onSearch?: (query: string) => void;
  /** Offer "add a new value" for the typed text when no option has exactly that text. The label
   * function turns the typed text into the row text (for example `Add "Sales" as a new job title`). */
  createLabel?: (text: string) => string;
  onCreate?: (text: string) => void;
  loading?: boolean;
  /** Text when the list is empty and nothing is typed. */
  emptyText?: string;
  testID?: string;
};

export function Picker(props: PickerProps) {
  return (
    <Modal
      visible={props.visible}
      transparent
      animationType="slide"
      statusBarTranslucent
      onRequestClose={props.onClose}
    >
      {/* Mounted only while open, so the search text starts empty each time. */}
      {props.visible ? <Sheet {...props} /> : null}
    </Modal>
  );
}

function Sheet({
  title,
  options,
  selected,
  onSelect,
  onClose,
  clearLabel,
  searchPlaceholder,
  searchable: forceSearch = false,
  onSearch,
  createLabel,
  onCreate,
  loading = false,
  emptyText,
  testID = "picker",
}: PickerProps) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState("");
  const searchable = forceSearch || Boolean(onSearch) || options.length > SEARCH_THRESHOLD;
  const markDirty = useMarkDirty();
  const typed = query.trim();
  const shown = useMemo(() => {
    const needle = typed.toLowerCase();
    if (!needle || onSearch) return options;
    return options.filter((o) => `${o.label} ${o.detail ?? ""}`.toLowerCase().includes(needle));
  }, [options, typed, onSearch]);
  const exists = options.some((o) => o.label.trim().toLowerCase() === typed.toLowerCase());
  const create = Boolean(onCreate && createLabel && typed && !exists);
  // At most MAX_ROWS rows are drawn; the rest is reached by typing (UI review M13).
  const hidden = Math.max(0, shown.length - MAX_ROWS);
  const drawn = hidden > 0 ? shown.slice(0, MAX_ROWS) : shown;
  const rows: (PickerOption | null)[] = clearLabel && !typed ? [null, ...drawn] : drawn;

  return (
    <View style={styles.root} testID={testID}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("close")}
        style={styles.backdrop}
        onPress={onClose}
      />
      <View
        style={[
          styles.sheet,
          {
            backgroundColor: theme.surface,
            borderColor: theme.border,
            paddingBottom: insets.bottom,
          },
        ]}
      >
        <View style={styles.header}>
          <Txt variant="sectionTitle" accessibilityRole="header" style={styles.title}>
            {title}
          </Txt>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("close")}
            onPress={onClose}
            android_ripple={{ color: theme.ripple, borderless: true }}
            style={styles.close}
            testID={`${testID}-close`}
          >
            <X size={22} strokeWidth={1.75} color={theme.textSecondary} />
          </Pressable>
        </View>
        {searchable ? (
          <View style={styles.search}>
            <SearchField
              value={query}
              onChangeText={(text) => {
                setQuery(text);
                onSearch?.(text);
              }}
              placeholder={searchPlaceholder ?? t("search")}
              testID={`${testID}-search`}
            />
          </View>
        ) : null}
        <FlatList
          data={rows}
          keyExtractor={(item) => item?.key ?? "__clear"}
          keyboardShouldPersistTaps="handled"
          style={[styles.list, { borderTopColor: theme.border }]}
          ItemSeparatorComponent={() => (
            <View style={[styles.separator, { backgroundColor: theme.border }]} />
          )}
          ListHeaderComponent={
            create && onCreate && createLabel ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={createLabel(typed)}
                onPress={() => {
                  markDirty();
                  onCreate(typed);
                }}
                android_ripple={{ color: theme.ripple }}
                style={[styles.row, { backgroundColor: theme.primarySubtle }]}
                testID={`${testID}-create`}
              >
                <Plus size={20} strokeWidth={2} color={theme.primary} />
                <Txt variant="body" tone="primary" style={styles.rowText} numberOfLines={2}>
                  {createLabel(typed)}
                </Txt>
              </Pressable>
            ) : undefined
          }
          ListFooterComponent={
            hidden > 0 ? (
              <Txt variant="caption" tone="muted" style={styles.empty} testID={`${testID}-more`}>
                {t("keepTyping", { more: hidden })}
              </Txt>
            ) : undefined
          }
          ListEmptyComponent={
            loading ? (
              <ActivityIndicator style={styles.empty} color={theme.primary} />
            ) : (
              <Txt variant="body" tone="secondary" style={styles.empty} testID={`${testID}-empty`}>
                {typed || !emptyText ? t("noMatches") : emptyText}
              </Txt>
            )
          }
          renderItem={({ item, index }) => {
            const key = item?.key ?? null;
            const label = item?.label ?? clearLabel ?? "";
            const active = key === selected;
            const previous = index > 0 ? rows[index - 1] : undefined;
            const heading = item?.group && item.group !== previous?.group ? item.group : null;
            return (
              <View>
                {heading ? (
                  <Txt
                    variant="caption"
                    tone="muted"
                    style={styles.group}
                    accessibilityRole="header"
                  >
                    {heading}
                  </Txt>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={item?.detail ? `${label}, ${item.detail}` : label}
                  accessibilityState={{ selected: active, disabled: Boolean(item?.disabled) }}
                  disabled={Boolean(item?.disabled)}
                  onPress={() => {
                    if (key !== selected) markDirty();
                    onSelect(key);
                  }}
                  android_ripple={{ color: theme.ripple }}
                  style={[
                    styles.row,
                    active && { backgroundColor: theme.primarySubtle },
                    item?.disabled && { opacity: 0.55 },
                  ]}
                  testID={`${testID}-option-${key ?? "clear"}`}
                >
                  <View style={styles.rowText}>
                    <Txt variant="body" tone={active ? "primary" : "text"} numberOfLines={2}>
                      {label}
                    </Txt>
                    {item?.detail ? (
                      <Txt variant="caption" tone="muted" numberOfLines={1}>
                        {item.detail}
                      </Txt>
                    ) : null}
                  </View>
                  {active ? <Check size={20} strokeWidth={2} color={theme.primary} /> : null}
                </Pressable>
              </View>
            );
          }}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: "flex-end" },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(10,17,32,0.45)" },
  sheet: {
    height: "72%",
    borderTopLeftRadius: radius.dialog,
    borderTopRightRadius: radius.dialog,
    borderWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: 0,
    overflow: "hidden",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: space.lg,
    paddingRight: space.xs,
    minHeight: 56,
  },
  title: { flex: 1 },
  close: { width: touch, height: touch, alignItems: "center", justifyContent: "center" },
  search: { paddingHorizontal: space.lg, paddingBottom: space.md },
  list: { flex: 1, borderTopWidth: StyleSheet.hairlineWidth },
  separator: { height: StyleSheet.hairlineWidth, marginLeft: space.lg },
  row: {
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
  },
  rowText: { flex: 1 },
  group: { paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.xs },
  empty: { textAlign: "center", padding: space.x3 },
});
