/** Small accessible building blocks shared by the screens. */
import type { ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

export const colors = {
  text: "#1b1f24",
  muted: "#57606a",
  primary: "#0b57d0",
  danger: "#b3261e",
  border: "#c9ced6",
  background: "#ffffff",
  surface: "#f4f6f8",
};

export function Screen({ children, scroll = true }: { children: ReactNode; scroll?: boolean }) {
  return (
    <SafeAreaView style={styles.safe} edges={["bottom", "left", "right"]}>
      {scroll ? (
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      ) : (
        <View style={[styles.content, styles.fill]}>{children}</View>
      )}
    </SafeAreaView>
  );
}

export function Title({ children }: { children: ReactNode }) {
  return (
    <Text accessibilityRole="header" style={styles.title}>
      {children}
    </Text>
  );
}

export function Body({ children, testID }: { children: ReactNode; testID?: string }) {
  return (
    <Text style={styles.body} testID={testID}>
      {children}
    </Text>
  );
}

export function Field({ label, ...input }: { label: string } & TextInputProps) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        style={styles.input}
        placeholderTextColor={colors.muted}
        autoCorrect={false}
        {...input}
      />
    </View>
  );
}

export function Button({
  label,
  onPress,
  disabled = false,
  busy = false,
  kind = "primary",
  testID,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
  kind?: "primary" | "secondary" | "danger";
  testID?: string;
}) {
  const inactive = disabled || busy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: inactive, busy }}
      disabled={inactive}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [
        styles.button,
        kind === "primary" && styles.primary,
        kind === "danger" && styles.danger,
        (pressed || inactive) && styles.dimmed,
      ]}
    >
      {busy ? <ActivityIndicator color={kind === "secondary" ? colors.primary : "#fff"} /> : null}
      <Text style={[styles.buttonText, kind !== "secondary" && styles.buttonTextOnColor]}>
        {label}
      </Text>
    </Pressable>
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
    <Text
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={styles.error}
      testID={testID}
    >
      {children}
    </Text>
  );
}

export function Row({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <View style={styles.row} accessible accessibilityLabel={`${label}: ${value || "—"}`}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue}>{value || "—"}</Text>
    </View>
  );
}

export function Loading() {
  return (
    <View style={styles.center}>
      <ActivityIndicator size="large" color={colors.primary} accessibilityLabel="Loading" />
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  content: { padding: 20, gap: 12 },
  fill: { flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  title: { fontSize: 24, fontWeight: "600", color: colors.text },
  body: { fontSize: 16, lineHeight: 22, color: colors.text },
  field: { gap: 4 },
  label: { fontSize: 14, color: colors.muted },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    color: colors.text,
  },
  button: {
    minHeight: 48,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 16,
  },
  primary: { backgroundColor: colors.primary },
  danger: { backgroundColor: colors.danger, borderColor: colors.danger },
  dimmed: { opacity: 0.6 },
  buttonText: { fontSize: 16, fontWeight: "600", color: colors.primary },
  buttonTextOnColor: { color: "#fff" },
  error: { color: colors.danger, fontSize: 15 },
  row: {
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  rowLabel: { fontSize: 13, color: colors.muted },
  rowValue: { fontSize: 16, color: colors.text },
});
