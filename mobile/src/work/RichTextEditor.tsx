/** The task description field on the phone: a text input with a formatting toolbar and a preview.
 * The value is plain text in a small Markdown subset (see richtext.ts). */
import { Bold, Heading2, Italic, Link2, List, ListOrdered } from "lucide-react-native";
import type { LucideIcon } from "lucide-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { insertLink, toggleLinePrefix, toggleWrap, type Edit, type LineKind } from "../richtext";
import { t } from "../strings";
import { radius, space, useTheme } from "../theme";
import { ConfirmDialog, SwitchRow, TextField, Txt } from "../ui";
import { RichText } from "./RichText";

type Selection = { start: number; end: number };

export function RichTextEditor({
  label,
  value,
  onChange,
  editable = true,
  maxLength = 4000,
  testID,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  editable?: boolean;
  maxLength?: number;
  testID?: string;
}) {
  const theme = useTheme();
  const [selection, setSelection] = useState<Selection>({ start: 0, end: 0 });
  const [preview, setPreview] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [address, setAddress] = useState("https://");
  const [addressError, setAddressError] = useState("");
  const [linkRange, setLinkRange] = useState<Selection>({ start: 0, end: 0 });

  if (!editable) {
    return (
      <View style={styles.readonly}>
        <Txt variant="label" tone="secondary">
          {label}
        </Txt>
        {value.trim() ? (
          <RichText value={value} testID={testID ? `${testID}-view` : undefined} />
        ) : (
          <Txt tone="muted">—</Txt>
        )}
      </View>
    );
  }

  const apply = (edit: Edit) => {
    if (edit.value.length > maxLength) return;
    onChange(edit.value);
    setSelection({ start: edit.start, end: edit.end });
  };
  const wrap = (marker: string) => apply(toggleWrap(value, selection.start, selection.end, marker));
  const prefix = (kind: LineKind) =>
    apply(toggleLinePrefix(value, selection.start, selection.end, kind));
  const openLink = () => {
    setLinkRange(selection);
    setAddress("https://");
    setAddressError("");
    setLinkOpen(true);
  };
  const addLink = () => {
    const edit = insertLink(value, linkRange.start, linkRange.end, address);
    if (!edit) {
      setAddressError(t("richLinkInvalid"));
      return;
    }
    setLinkOpen(false);
    apply(edit);
  };

  const tools: { key: string; label: string; icon: LucideIcon; run: () => void }[] = [
    { key: "bold", label: t("richBold"), icon: Bold, run: () => wrap("**") },
    { key: "italic", label: t("richItalic"), icon: Italic, run: () => wrap("*") },
    { key: "heading", label: t("richHeading"), icon: Heading2, run: () => prefix("h2") },
    { key: "bullets", label: t("richBullets"), icon: List, run: () => prefix("bullet") },
    { key: "numbers", label: t("richNumbers"), icon: ListOrdered, run: () => prefix("numbered") },
    { key: "link", label: t("richLink"), icon: Link2, run: openLink },
  ];

  return (
    <View style={styles.root}>
      {preview ? (
        <View style={styles.root}>
          <Txt variant="label" tone="secondary">
            {label}
          </Txt>
          <View
            style={[
              styles.preview,
              { borderColor: theme.borderStrong, backgroundColor: theme.surface },
            ]}
            testID={testID ? `${testID}-preview` : undefined}
          >
            {value.trim() ? <RichText value={value} /> : <Txt tone="muted">{t("richNothing")}</Txt>}
          </View>
        </View>
      ) : (
        <TextField
          label={label}
          value={value}
          multiline
          textAlignVertical="top"
          maxLength={maxLength}
          selection={selection}
          onSelectionChange={(e) => setSelection(e.nativeEvent.selection)}
          onChangeText={onChange}
          testID={testID}
        />
      )}
      <View
        style={styles.toolbar}
        accessibilityRole="toolbar"
        accessibilityLabel={t("richToolbar")}
      >
        {tools.map((tool) => (
          <Pressable
            key={tool.key}
            accessibilityRole="button"
            accessibilityLabel={tool.label}
            accessibilityState={{ disabled: preview }}
            disabled={preview}
            onPress={tool.run}
            testID={testID ? `${testID}-${tool.key}` : undefined}
            android_ripple={{ color: theme.ripple }}
            style={[
              styles.tool,
              { borderColor: theme.borderStrong, backgroundColor: theme.surface },
              preview && styles.dim,
            ]}
          >
            <tool.icon size={20} strokeWidth={1.75} color={theme.text} />
          </Pressable>
        ))}
      </View>
      <SwitchRow
        label={t("richPreview")}
        value={preview}
        onChange={setPreview}
        testID={testID ? `${testID}-toggle` : undefined}
      />
      <ConfirmDialog
        visible={linkOpen}
        title={t("richLinkTitle")}
        confirmLabel={t("richLinkAdd")}
        onConfirm={addLink}
        onCancel={() => setLinkOpen(false)}
        testID="rich-link-dialog"
      >
        <TextField
          label={t("richLinkAddress")}
          value={address}
          autoCapitalize="none"
          keyboardType="url"
          error={addressError || undefined}
          onChangeText={(next) => {
            setAddress(next);
            setAddressError("");
          }}
          testID="rich-link-address"
        />
      </ConfirmDialog>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: space.sm },
  readonly: { gap: space.xs },
  toolbar: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  tool: {
    minWidth: 48,
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderRadius: radius.control,
  },
  dim: { opacity: 0.5 },
  preview: {
    borderWidth: 1,
    borderRadius: radius.control,
    padding: space.md,
    minHeight: 72,
  },
});
