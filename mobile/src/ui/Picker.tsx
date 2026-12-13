/** A searchable choice list in a bottom sheet. Fixed data is chosen, never typed (DESIGN.md UX
 * rule 1); lists longer than seven options get a search field (rule 2). */
import { Check, X } from "lucide-react-native";
import { useMemo, useState } from "react";
import { FlatList, Modal, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { t } from "../strings";
import { radius, space, touch, useTheme } from "../theme";
import { SearchField } from "./controls";
import { Txt } from "./text";

export type PickerOption = { key: string; label: string; detail?: string };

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
  testID = "picker",
}: PickerProps) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState("");
  const searchable = options.length > SEARCH_THRESHOLD;
  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return options;
    return options.filter((o) => `${o.label} ${o.detail ?? ""}`.toLowerCase().includes(needle));
  }, [options, query]);
  const rows: (PickerOption | null)[] = clearLabel && !query.trim() ? [null, ...shown] : shown;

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
              onChangeText={setQuery}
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
          ListEmptyComponent={
            <Txt variant="body" tone="secondary" style={styles.empty} testID={`${testID}-empty`}>
              {t("noMatches")}
            </Txt>
          }
          renderItem={({ item }) => {
            const key = item?.key ?? null;
            const label = item?.label ?? clearLabel ?? "";
            const active = key === selected;
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={item?.detail ? `${label}, ${item.detail}` : label}
                accessibilityState={{ selected: active }}
                onPress={() => onSelect(key)}
                android_ripple={{ color: theme.ripple }}
                style={[styles.row, active && { backgroundColor: theme.primarySubtle }]}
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
  empty: { textAlign: "center", padding: space.x3 },
});
