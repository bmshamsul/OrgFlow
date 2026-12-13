/** Edit one part of an employee (personal, contact, job, reporting line or transfer) as a
 * full-screen form. The server rules are the web's: a transfer moves department and branch, then
 * a changed manager is saved with a separate update. */
import {
  employeesGet,
  employeesTransfer,
  employeesUpdate,
  type Employee,
} from "@orgflow/api-client";
import { UserX } from "lucide-react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { useReferenceData } from "../referenceData";
import { t } from "../strings";
import { space } from "../theme";
import {
  Body,
  Button,
  DateField,
  EmptyState,
  ErrorText,
  Picker,
  PickerField,
  PhoneField,
  Screen,
  SectionCard,
  Skeleton,
  TextField,
} from "../ui";
import { useSession } from "../SessionContext";
import { call, errorText, fieldErrors, useLoad, type Outcome } from "./api";
import {
  branchOptions,
  departmentOptions,
  useBranches,
  useDepartments,
  useManagerSuggestions,
} from "./data";
import { flash } from "./flash";
import { JobTitleField } from "./fields";
import { adminAccess } from "./permissions";
import { PersonPicker, suggestionsOf, type PersonRef } from "./PersonPicker";
import { QuickBranchSheet, QuickDepartmentSheet } from "./QuickCreate";

export type Section = "personal" | "contact" | "job" | "reporting" | "transfer";
const SECTIONS: Section[] = ["personal", "contact", "job", "reporting", "transfer"];

export default function EmployeeEdit() {
  const params = useLocalSearchParams<{ id: string; section: string }>();
  const id = String(params.id);
  const section = SECTIONS.find((s) => s === params.section) ?? "personal";
  const loaded = useLoad(() => call(employeesGet({ path: { employee_id: id } })), id);
  if (loaded.loading && !loaded.data)
    return (
      <Screen>
        <Skeleton height={56} />
        <Skeleton height={56} />
      </Screen>
    );
  if (!loaded.data)
    return (
      <Screen centered>
        <EmptyState icon={UserX} title={t("notFound")} testID="employee-missing" />
      </Screen>
    );
  return <Form employee={loaded.data} section={section} />;
}

const asRef = (
  e: { id: string; full_name: string; employee_code: string } | null,
): PersonRef | null =>
  e ? { id: e.id, full_name: e.full_name, employee_code: e.employee_code } : null;

function Form({ employee, section }: { employee: Employee; section: Section }) {
  const { me } = useSession();
  const access = adminAccess(me);
  const reference = useReferenceData();
  const departments = useDepartments(section === "transfer");
  const branches = useBranches(section === "transfer");
  const hasPersonal =
    employee.personal_email !== undefined || employee.personal_phone !== undefined;
  const [values, setValues] = useState<Record<string, string>>({
    first_name: employee.first_name,
    last_name: employee.last_name,
    personal_email: employee.personal_email ?? "",
    personal_phone: employee.personal_phone ?? "",
    work_email: employee.work_email,
    work_phone: employee.work_phone,
    employee_code: employee.employee_code,
    job_title: employee.job_title,
    joined_on: employee.joined_on ?? "",
  });
  const [branch, setBranch] = useState(employee.branch?.id ?? "");
  const [department, setDepartment] = useState(employee.department?.id ?? "");
  const [manager, setManager] = useState<PersonRef | null>(asRef(employee.manager));
  const [dotted, setDotted] = useState<PersonRef | null>(asRef(employee.dotted_line_manager));
  const touched = useRef({ manager: false, dotted: false });
  // A transfer that was saved before the manager update failed is not sent again on retry.
  const moved = useRef(false);
  const [pick, setPick] = useState<"branch" | "department" | null>(null);
  const [quick, setQuick] = useState<{ kind: "branch" | "department"; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const set = (key: string, value: string) => setValues((v) => ({ ...v, [key]: value }));
  const fields = fieldErrors(failure);

  // Suggestions for the placement (this employee and their reports are left out by the server).
  const placementChanged =
    section === "transfer" &&
    (branch !== employee.branch?.id || department !== employee.department?.id);
  const usesSuggestions = section === "reporting" || section === "transfer";
  const suggested = useManagerSuggestions(
    usesSuggestions ? department : "",
    usesSuggestions ? branch : "",
    employee.id,
  );
  const line = suggestionsOf(suggested.data?.line);
  const dottedLine = suggestionsOf(suggested.data?.dotted_line);
  useEffect(() => {
    const data = suggested.data;
    if (!data || !placementChanged) return;
    const find = (id: string | null | undefined, list: ReturnType<typeof suggestionsOf>) => {
      const hit = list.find((s) => s.person.id === id)?.person;
      return hit ? asRef(hit) : null;
    };
    if (!touched.current.manager)
      setManager(find(data.recommended?.manager_id, suggestionsOf(data.line)));
    if (!touched.current.dotted)
      setDotted(find(data.recommended?.dotted_line_manager_id, suggestionsOf(data.dotted_line)));
  }, [suggested.data, placementChanged]);

  async function save() {
    setBusy(true);
    setFailure(null);
    const keysOf: Record<string, string[]> = {
      personal: hasPersonal
        ? ["first_name", "last_name", "personal_email", "personal_phone"]
        : ["first_name", "last_name"],
      contact: ["work_email", "work_phone"],
      job: ["employee_code", "job_title", "joined_on"],
    };
    let result: Outcome<unknown>;
    if (section === "reporting") {
      const body: Record<string, string | null> = {};
      if ((manager?.id ?? null) !== (employee.manager?.id ?? null))
        body.manager_id = manager?.id ?? null;
      if ((dotted?.id ?? null) !== (employee.dotted_line_manager?.id ?? null))
        body.dotted_line_manager_id = dotted?.id ?? null;
      result = Object.keys(body).length
        ? await call(employeesUpdate({ path: { employee_id: employee.id }, body }))
        : { ok: true, data: employee };
    } else if (section === "transfer") {
      result = { ok: true, data: employee };
      const move = {
        department_id: department !== employee.department?.id ? department : undefined,
        branch_id: branch !== employee.branch?.id ? branch : undefined,
      };
      if ((move.department_id || move.branch_id) && !moved.current) {
        result = await call(employeesTransfer({ path: { employee_id: employee.id }, body: move }));
        moved.current = result.ok;
      }
      const body: Record<string, string | null> = {};
      if ((manager?.id ?? null) !== (employee.manager?.id ?? null))
        body.manager_id = manager?.id ?? null;
      if ((dotted?.id ?? null) !== (employee.dotted_line_manager?.id ?? null))
        body.dotted_line_manager_id = dotted?.id ?? null;
      if (result.ok && Object.keys(body).length)
        result = await call(employeesUpdate({ path: { employee_id: employee.id }, body }));
    } else {
      const body: Record<string, string | null> = {};
      for (const key of keysOf[section] ?? [])
        body[key] = key === "joined_on" ? values[key] || null : (values[key] ?? "");
      result = await call(employeesUpdate({ path: { employee_id: employee.id }, body }));
    }
    setBusy(false);
    if (result.ok) {
      flash(section === "transfer" ? t("employeeTransferred") : t("employeeSaved"));
      router.back();
    } else setFailure(result);
  }

  const text = (key: string, label: string, extra: object = {}) => (
    <TextField
      label={label}
      value={values[key] ?? ""}
      onChangeText={(v) => set(key, v)}
      error={fields[key]}
      testID={`edit-${key.replace(/_/g, "-")}`}
      {...extra}
    />
  );
  const branchRow = branches.data?.find((b) => b.id === branch);
  const departmentRow = departments.data?.find((d) => d.id === department);

  return (
    <Screen testID={`employee-edit-${section}`}>
      {failure && !failure.ok && Object.keys(fields).length === 0 ? (
        <ErrorText testID="edit-error">{errorText(failure)}</ErrorText>
      ) : null}
      {section === "personal" ? (
        <SectionCard title={t("personalDetails")}>
          <View style={styles.form}>
            {text("first_name", t("firstName"), { autoCapitalize: "words" })}
            {text("last_name", t("lastName"), { autoCapitalize: "words" })}
            {hasPersonal ? (
              <>
                {text("personal_email", t("personalEmail"), {
                  keyboardType: "email-address",
                  autoCapitalize: "none",
                })}
                <PhoneField
                  label={t("personalPhone")}
                  value={values.personal_phone ?? ""}
                  onChange={(v) => set("personal_phone", v)}
                  reference={reference}
                  error={fields.personal_phone}
                  testID="edit-personal-phone"
                />
              </>
            ) : null}
          </View>
        </SectionCard>
      ) : null}
      {section === "contact" ? (
        <SectionCard title={t("workContact")}>
          <View style={styles.form}>
            {text("work_email", t("workEmail"), {
              keyboardType: "email-address",
              autoCapitalize: "none",
            })}
            <PhoneField
              label={t("workPhone")}
              value={values.work_phone ?? ""}
              onChange={(v) => set("work_phone", v)}
              reference={reference}
              error={fields.work_phone}
              testID="edit-work-phone"
            />
          </View>
        </SectionCard>
      ) : null}
      {section === "job" ? (
        <SectionCard title={t("jobDetails")}>
          <View style={styles.form}>
            {text("employee_code", t("employeeCode"), { autoCapitalize: "characters" })}
            <JobTitleField
              value={values.job_title ?? ""}
              onChange={(v) => set("job_title", v)}
              error={fields.job_title}
            />
            <DateField
              label={t("joinedOn")}
              value={values.joined_on ?? ""}
              onChange={(v) => set("joined_on", v)}
              error={fields.joined_on}
              testID="edit-joined-on"
            />
          </View>
        </SectionCard>
      ) : null}
      {section === "transfer" ? (
        <SectionCard title={t("placement")}>
          <View style={styles.form}>
            <Body tone="secondary">{t("transferHelp")}</Body>
            <PickerField
              label={t("branch")}
              value={branchRow?.name ?? employee.branch?.name}
              placeholder={t("selectBranch")}
              onPress={() => setPick("branch")}
              error={fields.branch_id}
              testID="branch-field"
            />
            <PickerField
              label={t("department")}
              value={departmentRow?.name ?? employee.department?.name}
              placeholder={t("selectDepartment")}
              onPress={() => setPick("department")}
              error={fields.department_id}
              testID="department-field"
            />
          </View>
        </SectionCard>
      ) : null}
      {section === "reporting" || section === "transfer" ? (
        <SectionCard title={t("reportingLine")}>
          <View style={styles.form}>
            {section === "transfer" ? (
              <Body tone="secondary">{t("transferManagerHelp")}</Body>
            ) : null}
            <PersonPicker
              label={t("reportsTo")}
              value={manager}
              onChange={(p) => {
                touched.current.manager = true;
                setManager(p);
              }}
              suggestions={line}
              exclude={employee.id}
              clearLabel={t("noManager")}
              error={fields.manager_id}
              helper={t("managerSuggestHint")}
              testID="manager-field"
            />
            <PersonPicker
              label={t("dottedLineManager")}
              value={dotted}
              onChange={(p) => {
                touched.current.dotted = true;
                setDotted(p);
              }}
              suggestions={dottedLine}
              exclude={employee.id}
              clearLabel={t("noDottedLine")}
              error={fields.dotted_line_manager_id}
              helper={t("dottedLineHelp")}
              placeholder={t("none")}
              testID="dotted-field"
            />
          </View>
        </SectionCard>
      ) : null}
      <View style={styles.actions}>
        <View style={styles.grow}>
          <Button
            label={t("cancel")}
            kind="outlined"
            onPress={() => router.back()}
            disabled={busy}
            testID="edit-cancel"
          />
        </View>
        <View style={styles.grow}>
          <Button label={t("save")} busy={busy} onPress={() => void save()} testID="edit-save" />
        </View>
      </View>
      <Picker
        visible={pick === "branch"}
        title={t("branch")}
        options={branchOptions(branches.data)}
        selected={branch || null}
        searchable
        searchPlaceholder={t("searchBranches")}
        createLabel={
          access.manageBranches ? (text) => t("addBranchOption", { name: text }) : undefined
        }
        onCreate={
          access.manageBranches
            ? (text) => {
                setPick(null);
                setQuick({ kind: "branch", name: text });
              }
            : undefined
        }
        onClose={() => setPick(null)}
        onSelect={(key) => {
          if (key) setBranch(key);
          setPick(null);
        }}
        testID="picker-branch"
      />
      <Picker
        visible={pick === "department"}
        title={t("department")}
        options={departmentOptions(departments.data)}
        selected={department || null}
        searchable
        searchPlaceholder={t("searchDepartments")}
        createLabel={
          access.manageDepartments ? (text) => t("addDepartmentOption", { name: text }) : undefined
        }
        onCreate={
          access.manageDepartments
            ? (text) => {
                setPick(null);
                setQuick({ kind: "department", name: text });
              }
            : undefined
        }
        onClose={() => setPick(null)}
        onSelect={(key) => {
          if (key) setDepartment(key);
          setPick(null);
        }}
        testID="picker-department"
      />
      <QuickBranchSheet
        visible={quick?.kind === "branch"}
        initialName={quick?.name ?? ""}
        reference={reference}
        onClose={() => setQuick(null)}
        onCreated={(created) => {
          setQuick(null);
          branches.reload();
          setBranch(created.id);
        }}
      />
      <QuickDepartmentSheet
        visible={quick?.kind === "department"}
        initialName={quick?.name ?? ""}
        departments={departments.data ?? []}
        mayTopLevel={access.departmentsEverywhere}
        onClose={() => setQuick(null)}
        onCreated={(created) => {
          setQuick(null);
          departments.reload();
          setDepartment(created.id);
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  form: { gap: space.md },
  actions: { flexDirection: "row", gap: space.md },
  grow: { flex: 1 },
});
