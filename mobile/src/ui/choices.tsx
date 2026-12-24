/** Checkbox and radio rows for choices that are all visible at once (weekly days off, access
 * level rights). Rows are at least 48 dp tall and announce their state to TalkBack. */
import { Check } from "lucide-react-native";
import { Pressable, StyleSheet, View } from "react-native";

import { space, touch, useTheme } from "../theme";
import { useMarkDirty } from "./controls";
import { Txt } from "./text";

type RowProps = {
  label: string;
  help?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  testID?: string;
};

export function CheckRow({ label, help, checked, onChange, disabled = false, testID }: RowProps) {
  const theme = useTheme();
  const markDirty = useMarkDirty();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={() => {
        markDirty();
        onChange(!checked);
      }}
      android_ripple={{ color: theme.ripple }}
      testID={testID}
      style={[styles.row, disabled && styles.disabled]}
    >
      <View
        style={[
          styles.box,
          {
            borderColor: checked ? theme.primary : theme.borderStrong,
            backgroundColor: checked ? theme.primary : theme.surface,
          },
        ]}
      >
        {checked ? <Check size={16} strokeWidth={3} color={theme.onPrimary} /> : null}
      </View>
      <View style={styles.text}>
        <Txt variant="body">{label}</Txt>
        {help ? (
          <Txt variant="secondary" tone="secondary">
            {help}
          </Txt>
        ) : null}
      </View>
    </Pressable>
  );
}

export function RadioRow({
  label,
  help,
  checked,
  onChange,
  disabled = false,
  testID,
}: Omit<RowProps, "onChange"> & { onChange: () => void }) {
  const theme = useTheme();
  const markDirty = useMarkDirty();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityHint={help}
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={() => {
        if (!checked) markDirty();
        onChange();
      }}
      android_ripple={{ color: theme.ripple }}
      testID={testID}
      style={[styles.row, disabled && styles.disabled]}
    >
      <View style={[styles.radio, { borderColor: checked ? theme.primary : theme.borderStrong }]}>
        {checked ? <View style={[styles.dot, { backgroundColor: theme.primary }]} /> : null}
      </View>
      <View style={styles.text}>
        <Txt variant="body">{label}</Txt>
        {help ? (
          <Txt variant="secondary" tone="secondary">
            {help}
          </Txt>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    minHeight: touch,
    paddingVertical: space.xs,
  },
  disabled: { opacity: 0.6 },
  text: { flex: 1, gap: 2 },
  box: {
    width: 22,
    height: 22,
    borderRadius: 4,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  radio: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  dot: { width: 10, height: 10, borderRadius: 5 },
});
