/** Edit a department (name, code, description, parent, head) or a branch (name, code, address,
 * phone, head) as a full-screen form. */
import {
  branchesGet,
  branchesUpdate,
  departmentsGet,
  departmentsUpdate,
  employeesGet,
  type Branch,
  type Department,
} from "@orgflow/api-client";
import { Network, Store } from "lucide-react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { useSession } from "../SessionContext";
import { useReferenceData } from "../referenceData";
import { t } from "../strings";
import { space } from "../theme";
import {
  Button,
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
import { call, errorText, fieldErrors, useLoad, type Outcome } from "./api";
import { departmentOptions, useDepartments } from "./data";
import { flash } from "./flash";
import { adminAccess } from "./permissions";
import { PersonPicker, type PersonRef } from "./PersonPicker";

async function personRef(id: string | null): Promise<PersonRef | null> {
  if (!id) return null;
  const result = await call(employeesGet({ path: { employee_id: id } }));
  return result.ok
    ? { id, full_name: result.data.full_name, employee_code: result.data.employee_code }
    : null;
}

export function DepartmentEdit() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const loaded = useLoad(async () => {
    const found = await call(departmentsGet({ path: { department_id: String(id) } }));
    if (!found.ok) return found;
    return {
      ok: true as const,
      data: { department: found.data, head: await personRef(found.data.head_id) },
    };
  }, String(id));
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
        <EmptyState icon={Network} title={t("notFound")} testID="department-missing" />
      </Screen>
    );
  return <DepartmentForm department={loaded.data.department} head={loaded.data.head} />;
}

function DepartmentForm({
  department,
  head: initialHead,
}: {
  department: Department;
  head: PersonRef | null;
}) {
  const { me } = useSession();
  const access = adminAccess(me);
  const departments = useDepartments();
  const [form, setForm] = useState({
    name: department.name,
    code: department.code,
    description: department.description,
    parent_id: department.parent_id ?? "",
  });
  const [head, setHead] = useState<PersonRef | null>(initialHead);
  const [pickParent, setPickParent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const fields = fieldErrors(failure);
  const options = departmentOptions(departments.data).filter((o) => o.key !== department.id);

  async function save() {
    setBusy(true);
    setFailure(null);
    const result = await call(
      departmentsUpdate({
        path: { department_id: department.id },
        body: {
          name: form.name.trim(),
          code: form.code.trim(),
          description: form.description.trim(),
          parent_id: form.parent_id || null,
          ...(access.browsePeople ? { head_id: head?.id ?? null } : {}),
        },
      }),
    );
    setBusy(false);
    if (result.ok) {
      flash(t("detailsSaved"));
      router.back();
    } else setFailure(result);
  }

  return (
    <Screen testID="department-edit">
      {failure && !failure.ok && Object.keys(fields).length === 0 ? (
        <ErrorText testID="edit-error">{errorText(failure)}</ErrorText>
      ) : null}
      <SectionCard title={t("tabDetails")}>
        <View style={styles.form}>
          <TextField
            label={t("name")}
            value={form.name}
            onChangeText={(v) => setForm({ ...form, name: v })}
            error={fields.name}
            testID="edit-name"
          />
          <TextField
            label={t("code")}
            value={form.code}
            onChangeText={(v) => setForm({ ...form, code: v })}
            autoCapitalize="characters"
            error={fields.code}
            testID="edit-code"
          />
          <TextField
            label={t("description")}
            value={form.description}
            onChangeText={(v) => setForm({ ...form, description: v })}
            error={fields.description}
            testID="edit-description"
          />
          <PickerField
            label={t("parentDepartment")}
            value={options.find((o) => o.key === form.parent_id)?.label}
            placeholder={t("noParent")}
            onPress={() => setPickParent(true)}
            error={fields.parent_id}
            testID="edit-parent"
          />
          {access.browsePeople ? (
            <PersonPicker
              label={t("headPicker")}
              value={head}
              onChange={setHead}
              clearLabel={t("noHead")}
              placeholder={t("noHead")}
              error={fields.head_id}
              testID="edit-head"
            />
          ) : null}
        </View>
      </SectionCard>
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
        visible={pickParent}
        title={t("parentDepartment")}
        options={options}
        selected={form.parent_id || null}
        clearLabel={t("noParent")}
        searchable
        searchPlaceholder={t("searchDepartments")}
        onClose={() => setPickParent(false)}
        onSelect={(key) => {
          setForm({ ...form, parent_id: key ?? "" });
          setPickParent(false);
        }}
        testID="picker-parent"
      />
    </Screen>
  );
}

export function BranchEdit() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const loaded = useLoad(async () => {
    const found = await call(branchesGet({ path: { branch_id: String(id) } }));
    if (!found.ok) return found;
    return {
      ok: true as const,
      data: { branch: found.data, head: await personRef(found.data.head_id) },
    };
  }, String(id));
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
        <EmptyState icon={Store} title={t("notFound")} testID="branch-missing" />
      </Screen>
    );
  return <BranchForm branch={loaded.data.branch} head={loaded.data.head} />;
}

function BranchForm({ branch, head: initialHead }: { branch: Branch; head: PersonRef | null }) {
  const { me } = useSession();
  const access = adminAccess(me);
  const reference = useReferenceData();
  const [form, setForm] = useState({
    name: branch.name,
    code: branch.code,
    country: branch.country,
    city: branch.city,
    address: branch.address,
    phone: branch.phone,
  });
  const [head, setHead] = useState<PersonRef | null>(initialHead);
  const [pickCountry, setPickCountry] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const fields = fieldErrors(failure);
  const countries = (reference?.countries ?? []).map((c) => ({ key: c.code, label: c.name }));
  const set = (key: keyof typeof form, value: string) => setForm((f) => ({ ...f, [key]: value }));

  async function save() {
    setBusy(true);
    setFailure(null);
    const result = await call(
      branchesUpdate({
        path: { branch_id: branch.id },
        body: {
          ...form,
          name: form.name.trim(),
          code: form.code.trim(),
          ...(access.browsePeople ? { head_id: head?.id ?? null } : {}),
        },
      }),
    );
    setBusy(false);
    if (result.ok) {
      flash(t("detailsSaved"));
      router.back();
    } else setFailure(result);
  }

  return (
    <Screen testID="branch-edit">
      {failure && !failure.ok && Object.keys(fields).length === 0 ? (
        <ErrorText testID="edit-error">{errorText(failure)}</ErrorText>
      ) : null}
      <SectionCard title={t("tabDetails")}>
        <View style={styles.form}>
          <TextField
            label={t("name")}
            value={form.name}
            onChangeText={(v) => set("name", v)}
            error={fields.name}
            testID="edit-name"
          />
          <TextField
            label={t("code")}
            value={form.code}
            onChangeText={(v) => set("code", v)}
            autoCapitalize="characters"
            error={fields.code}
            testID="edit-code"
          />
          <PickerField
            label={t("country")}
            value={countries.find((c) => c.key === form.country)?.label}
            placeholder={t("selectCountry")}
            onPress={() => setPickCountry(true)}
            error={fields.country}
            testID="edit-country"
          />
          <TextField
            label={t("city")}
            value={form.city}
            onChangeText={(v) => set("city", v)}
            error={fields.city}
            testID="edit-city"
          />
          <TextField
            label={t("address")}
            value={form.address}
            onChangeText={(v) => set("address", v)}
            error={fields.address}
            testID="edit-address"
          />
          <PhoneField
            label={t("phone")}
            value={form.phone}
            onChange={(v) => set("phone", v)}
            reference={reference}
            defaultCountry={form.country}
            error={fields.phone}
            testID="edit-phone"
          />
          {access.browsePeople ? (
            <PersonPicker
              label={t("branchHeadPicker")}
              value={head}
              onChange={setHead}
              clearLabel={t("noHead")}
              placeholder={t("noHead")}
              error={fields.head_id}
              testID="edit-head"
            />
          ) : null}
        </View>
      </SectionCard>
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
        visible={pickCountry}
        title={t("country")}
        options={countries}
        selected={form.country || null}
        clearLabel={form.country ? t("none") : undefined}
        searchable
        onClose={() => setPickCountry(false)}
        onSelect={(key) => {
          set("country", key ?? "");
          setPickCountry(false);
        }}
        testID="picker-country"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  form: { gap: space.md },
  actions: { flexDirection: "row", gap: space.md },
  grow: { flex: 1 },
});
