/** Inline "add a new branch / department" from a choice list: a small form in a bottom sheet. The
 * new record is created at once and handed back so the list can select it. */
import {
  branchesCreate,
  departmentsCreate,
  type Branch,
  type Department,
  type ReferenceData,
} from "@orgflow/api-client";
import { useState, type ReactNode } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { t } from "../strings";
import { radius, space, useTheme } from "../theme";
import {
  Button,
  ConfirmDialog,
  DirtyContext,
  ErrorText,
  Picker,
  PickerField,
  TextField,
  Txt,
  type PickerOption,
} from "../ui";
import { call, errorText, fieldErrors, type Outcome } from "./api";

export const TOP_LEVEL = "__top__";

export function FormSheet({
  visible,
  title,
  onClose,
  children,
  testID,
}: {
  visible: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  testID: string;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [dirty, setDirty] = useState(false);
  const [asking, setAsking] = useState(false);
  const [wasVisible, setWasVisible] = useState(visible);
  if (wasVisible !== visible) {
    setWasVisible(visible);
    if (!visible) {
      setDirty(false);
      setAsking(false);
    }
  }
  // Back, the backdrop and the close action ask first when something was typed (UI review M2).
  const requestClose = () => (dirty ? setAsking(true) : onClose());
  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      statusBarTranslucent
      onRequestClose={requestClose}
    >
      {visible ? (
        <DirtyContext.Provider value={() => setDirty(true)}>
          <KeyboardAvoidingView
            style={styles.root}
            behavior={Platform.OS === "ios" ? "padding" : undefined}
            testID={testID}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("close")}
              style={styles.backdrop}
              onPress={requestClose}
            />
            <View
              style={[
                styles.sheet,
                {
                  backgroundColor: theme.surface,
                  borderColor: theme.border,
                  paddingBottom: insets.bottom + space.lg,
                },
              ]}
            >
              <Txt variant="sectionTitle" accessibilityRole="header">
                {title}
              </Txt>
              <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
                {children}
              </ScrollView>
            </View>
            <ConfirmDialog
              visible={asking}
              title={t("discardTitle")}
              body={t("discardBody")}
              confirmLabel={t("discardConfirm")}
              cancelLabel={t("discardKeep")}
              danger
              onConfirm={onClose}
              onCancel={() => setAsking(false)}
              testID="discard-confirm"
            />
          </KeyboardAvoidingView>
        </DirtyContext.Provider>
      ) : null}
    </Modal>
  );
}

export function QuickBranchSheet({
  visible,
  initialName,
  reference,
  onCreated,
  onClose,
}: {
  visible: boolean;
  initialName: string;
  reference: ReferenceData | null;
  onCreated: (branch: Branch) => void;
  onClose: () => void;
}) {
  return (
    <FormSheet
      visible={visible}
      title={t("addBranchTitle")}
      onClose={onClose}
      testID="quick-branch"
    >
      <BranchForm
        initialName={initialName}
        reference={reference}
        onCreated={onCreated}
        onClose={onClose}
      />
    </FormSheet>
  );
}

function BranchForm({
  initialName,
  reference,
  onCreated,
  onClose,
}: {
  initialName: string;
  reference: ReferenceData | null;
  onCreated: (branch: Branch) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(initialName);
  const [code, setCode] = useState("");
  const [city, setCity] = useState("");
  const [country, setCountry] = useState("");
  const [pickCountry, setPickCountry] = useState(false);
  const [problem, setProblem] = useState("");
  const [failure, setFailure] = useState<Outcome<Branch> | null>(null);
  const [busy, setBusy] = useState(false);
  const fields = fieldErrors(failure);
  const countryOptions: PickerOption[] = (reference?.countries ?? []).map((c) => ({
    key: c.code,
    label: c.name,
  }));

  async function save() {
    if (!name.trim()) return setProblem(t("branchNameRequired"));
    setProblem("");
    setBusy(true);
    const result = await call(
      branchesCreate({
        body: { name: name.trim(), code: code.trim(), city: city.trim(), country },
      }),
    );
    setBusy(false);
    if (result.ok) onCreated(result.data);
    else setFailure(result);
  }

  return (
    <>
      {failure && !failure.ok && Object.keys(fields).length === 0 ? (
        <ErrorText testID="quick-error">{errorText(failure)}</ErrorText>
      ) : null}
      <TextField
        label={t("name")}
        value={name}
        onChangeText={setName}
        error={problem || fields.name}
        testID="quick-name"
      />
      <TextField
        label={t("code")}
        value={code}
        onChangeText={setCode}
        autoCapitalize="characters"
        error={fields.code}
        testID="quick-code"
      />
      <PickerField
        label={t("country")}
        value={countryOptions.find((o) => o.key === country)?.label}
        placeholder={t("selectCountry")}
        onPress={() => setPickCountry(true)}
        error={fields.country}
        testID="quick-country"
      />
      <TextField
        label={t("city")}
        value={city}
        onChangeText={setCity}
        error={fields.city}
        testID="quick-city"
      />
      <View style={styles.actions}>
        <Button
          label={t("cancel")}
          kind="text"
          fullWidth={false}
          onPress={onClose}
          testID="quick-cancel"
        />
        <Button
          label={t("addBranchSave")}
          fullWidth={false}
          busy={busy}
          onPress={() => void save()}
          testID="quick-save"
        />
      </View>
      <Picker
        visible={pickCountry}
        title={t("country")}
        options={countryOptions}
        selected={country || null}
        clearLabel={country ? t("none") : undefined}
        searchable
        onClose={() => setPickCountry(false)}
        onSelect={(key) => {
          setCountry(key ?? "");
          setPickCountry(false);
        }}
        testID="quick-country-picker"
      />
    </>
  );
}

export function QuickDepartmentSheet({
  visible,
  initialName,
  departments,
  mayTopLevel,
  onCreated,
  onClose,
}: {
  visible: boolean;
  initialName: string;
  departments: Department[];
  /** Organization-wide department managers may create a top-level department. */
  mayTopLevel: boolean;
  onCreated: (department: Department) => void;
  onClose: () => void;
}) {
  return (
    <FormSheet
      visible={visible}
      title={t("addDepartmentTitle")}
      onClose={onClose}
      testID="quick-department"
    >
      <DepartmentForm
        initialName={initialName}
        departments={departments}
        mayTopLevel={mayTopLevel}
        onCreated={onCreated}
        onClose={onClose}
      />
    </FormSheet>
  );
}

function DepartmentForm({
  initialName,
  departments,
  mayTopLevel,
  onCreated,
  onClose,
}: {
  initialName: string;
  departments: Department[];
  mayTopLevel: boolean;
  onCreated: (department: Department) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(initialName);
  const [code, setCode] = useState("");
  const [parent, setParent] = useState("");
  const [pickParent, setPickParent] = useState(false);
  const [problem, setProblem] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<Outcome<Department> | null>(null);
  const [busy, setBusy] = useState(false);
  const fields = fieldErrors(failure);
  const options: PickerOption[] = [
    ...(mayTopLevel ? [{ key: TOP_LEVEL, label: t("topLevel") }] : []),
    ...departments
      .filter((d) => d.is_active)
      .map((d) => ({ key: d.id, label: d.name, detail: d.code || undefined })),
  ];

  async function save() {
    const issues: Record<string, string> = {};
    if (!name.trim()) issues.name = t("departmentNameRequired");
    if (!parent) issues.parent_id = t("parentRequired");
    setProblem(issues);
    if (Object.keys(issues).length) return;
    setBusy(true);
    const result = await call(
      departmentsCreate({
        body: {
          name: name.trim(),
          code: code.trim(),
          parent_id: parent === TOP_LEVEL ? null : parent,
        },
      }),
    );
    setBusy(false);
    if (result.ok) onCreated(result.data);
    else setFailure(result);
  }

  return (
    <>
      {failure && !failure.ok && Object.keys(fields).length === 0 ? (
        <ErrorText testID="quick-error">{errorText(failure)}</ErrorText>
      ) : null}
      <TextField
        label={t("name")}
        value={name}
        onChangeText={setName}
        error={problem.name || fields.name}
        testID="quick-name"
      />
      <TextField
        label={t("code")}
        value={code}
        onChangeText={setCode}
        autoCapitalize="characters"
        error={fields.code}
        testID="quick-code"
      />
      <PickerField
        label={t("parentDepartment")}
        value={options.find((o) => o.key === parent)?.label}
        placeholder={t("selectDepartment")}
        helper={t("parentHelp")}
        onPress={() => setPickParent(true)}
        error={problem.parent_id || fields.parent_id}
        testID="quick-parent"
      />
      <View style={styles.actions}>
        <Button
          label={t("cancel")}
          kind="text"
          fullWidth={false}
          onPress={onClose}
          testID="quick-cancel"
        />
        <Button
          label={t("addDepartmentSave")}
          fullWidth={false}
          busy={busy}
          onPress={() => void save()}
          testID="quick-save"
        />
      </View>
      <Picker
        visible={pickParent}
        title={t("parentDepartment")}
        options={options}
        selected={parent || null}
        onClose={() => setPickParent(false)}
        onSelect={(key) => {
          setParent(key ?? "");
          setPickParent(false);
        }}
        testID="quick-parent-picker"
      />
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: "flex-end" },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(10,17,32,0.45)" },
  sheet: {
    maxHeight: "85%",
    borderTopLeftRadius: radius.dialog,
    borderTopRightRadius: radius.dialog,
    borderWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: 0,
    padding: space.lg,
    gap: space.md,
  },
  body: { gap: space.md },
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: space.sm },
});
