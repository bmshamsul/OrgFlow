/** Fields shared by the employee forms: automatic employee code and job title. */
import { employeesNextCode } from "@orgflow/api-client";
import { Hash } from "lucide-react-native";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { t } from "../strings";
import { space, useTheme } from "../theme";
import { Button, Picker, PickerField, TextField, Txt } from "../ui";
import { call, useLoad } from "./api";
import { useJobTitles } from "./data";

/** New employees get the next code of the organization's sequence when they are saved. The preview
 * is shown; "Enter a code myself" switches to a typed code. In automatic mode the form sends no
 * code and the server assigns it. */
export function EmployeeCodeField({
  value,
  manual,
  onChange,
  onManualChange,
  error,
}: {
  value: string;
  manual: boolean;
  onChange: (value: string) => void;
  onManualChange: (manual: boolean) => void;
  error?: string;
}) {
  const theme = useTheme();
  const next = useLoad(() => call(employeesNextCode()), "next-code", !manual);
  if (manual) {
    return (
      <View style={styles.stack}>
        <TextField
          label={t("employeeCode")}
          value={value}
          onChangeText={onChange}
          autoCapitalize="characters"
          error={error}
          testID="employee-code"
        />
        <Button
          label={t("useAutomaticCode")}
          kind="text"
          fullWidth={false}
          onPress={() => {
            onChange("");
            onManualChange(false);
          }}
          testID="code-automatic"
        />
      </View>
    );
  }
  return (
    <View style={styles.stack}>
      <Txt variant="label" tone="secondary">
        {t("employeeCode")}
      </Txt>
      <View
        style={[styles.auto, { borderColor: theme.border, backgroundColor: theme.surfaceMuted }]}
        accessible
        accessibilityLabel={`${t("employeeCode")}: ${next.data?.code ?? ""} ${t("codeAssignedAutomatically")}`}
      >
        <Hash size={18} strokeWidth={1.75} color={theme.textMuted} />
        <Txt variant="cardTitle" testID="code-preview">
          {next.data?.code ?? "…"}
        </Txt>
        <Txt variant="secondary" tone="muted" style={styles.grow}>
          {t("codeAssignedAutomatically")}
        </Txt>
      </View>
      {error ? (
        <Txt variant="secondary" tone="danger">
          {error}
        </Txt>
      ) : null}
      <Button
        label={t("enterCodeMyself")}
        kind="text"
        fullWidth={false}
        onPress={() => onManualChange(true)}
        testID="code-manual"
      />
    </View>
  );
}

/** Job title chosen from the organization's list; a new title can be typed and is added to the list
 * for everyone when the employee is saved. */
export function JobTitleField({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: (value: string) => void;
  error?: string;
}) {
  const [open, setOpen] = useState(false);
  const titles = useJobTitles();
  const options = (titles.data ?? []).map((name) => ({ key: name, label: name }));
  return (
    <>
      <PickerField
        label={t("jobTitle")}
        value={value}
        placeholder={t("jobTitlePlaceholder")}
        helper={t("jobTitleHint")}
        onPress={() => setOpen(true)}
        error={error}
        testID="job-title"
      />
      <Picker
        visible={open}
        title={t("jobTitle")}
        options={options}
        selected={value || null}
        clearLabel={value ? t("noJobTitle") : undefined}
        searchable
        searchPlaceholder={t("searchJobTitles")}
        loading={titles.loading}
        emptyText={t("jobTitleEmpty")}
        createLabel={(text) => t("addJobTitle", { name: text })}
        onCreate={(text) => {
          onChange(text);
          setOpen(false);
        }}
        onClose={() => setOpen(false)}
        onSelect={(key) => {
          onChange(key ?? "");
          setOpen(false);
        }}
        testID="job-title-picker"
      />
    </>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 6 },
  auto: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    minHeight: 52,
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 14,
    paddingVertical: space.sm,
  },
  grow: { flex: 1 },
});
