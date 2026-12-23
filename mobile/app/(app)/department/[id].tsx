import {
  departmentsDeactivate,
  departmentsGet,
  departmentsList,
  departmentsReactivate,
  employeesGet,
  type Department,
} from "@orgflow/api-client";
import type { Employee } from "@orgflow/api-client";
import { Network, Pencil, Plus, Power, PowerOff, Workflow } from "lucide-react-native";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { call, errorText, type Outcome } from "../../../src/admin/api";
import { takeFlash } from "../../../src/admin/flash";
import { adminAccess } from "../../../src/admin/permissions";
import { PeopleList } from "../../../src/PeopleList";
import { accessFor } from "../../../src/navigation";
import { useSession } from "../../../src/SessionContext";
import { t } from "../../../src/strings";
import { space } from "../../../src/theme";
import {
  Button,
  Chip,
  ConfirmDialog,
  EmptyState,
  ErrorText,
  ListGroup,
  ListRow,
  Notice,
  PageHeader,
  PersonRow,
  Screen,
  SectionCard,
  Skeleton,
  Snackbar,
  StatusPill,
} from "../../../src/ui";

/** A department: its head, sub-departments and people (including those of its sub-departments).
 * The server returns only what the caller may see. */
export default function DepartmentPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <DepartmentView key={String(id)} id={String(id)} />;
}

function DepartmentView({ id }: { id: string }) {
  const { me } = useSession();
  const access = accessFor(me);
  const admin = adminAccess(me);
  const [nonce, setNonce] = useState(0);
  const [message, setMessage] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const first = useRef(true);
  // Back from the edit form: reload and show what it saved.
  useFocusEffect(
    useCallback(() => {
      const saved = takeFlash();
      if (saved) setMessage(saved);
      if (first.current) first.current = false;
      else setNonce((n) => n + 1);
    }, []),
  );
  const [department, setDepartment] = useState<Department | null>(null);
  const [all, setAll] = useState<Department[]>([]);
  const [head, setHead] = useState<Employee | null>(null);
  const [missing, setMissing] = useState(false);
  const [people, setPeople] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    departmentsGet({ path: { department_id: id } })
      .then((result) => {
        if (!active) return;
        if (result.data) setDepartment(result.data);
        else setMissing(true);
      })
      .catch(() => active && setMissing(true));
    departmentsList({ query: { page_size: 100 } })
      .then((result) => active && setAll(result.data?.results ?? []))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [id, nonce]);

  async function setActive(active: boolean, confirmed = false) {
    setBusy(true);
    setActionError("");
    const result: Outcome<unknown> = active
      ? await call(departmentsReactivate({ path: { department_id: id } }))
      : await call(
          departmentsDeactivate({
            path: { department_id: id },
            body: confirmed ? { confirm: true } : {},
          }),
        );
    setBusy(false);
    if (result.ok) {
      setConfirming(false);
      setMessage(active ? t("departmentReactivated") : t("departmentDeactivated"));
      setNonce((n) => n + 1);
      return;
    }
    const needs = result.details.some((d) => d.code === "CONFIRMATION_REQUIRED");
    if (needs && !confirmed) setConfirming(true);
    else {
      setConfirming(false);
      setActionError(errorText(result));
    }
  }

  const headId = department?.head_id ?? null;
  useEffect(() => {
    let active = true;
    if (!headId || !access.directory) return undefined;
    employeesGet({ path: { employee_id: headId } })
      .then((result) => active && setHead(result.data ?? null))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [headId, access.directory]);

  if (missing) {
    return (
      <Screen centered>
        <EmptyState icon={Network} title={t("notFound")} testID="department-missing" />
      </Screen>
    );
  }
  if (!department) {
    return (
      <Screen>
        <Skeleton height={48} />
        <Skeleton height={96} />
      </Screen>
    );
  }

  const parent = all.find((d) => d.id === department.parent_id);
  const children = all
    .filter((d) => d.parent_id === department.id)
    .sort((a, b) => a.name.localeCompare(b.name));
  const counts = [
    people !== null
      ? people === 1
        ? t("peopleCountOne")
        : t("peopleCount", { count: people })
      : "",
    children.length
      ? children.length === 1
        ? t("subDepartmentsOne")
        : t("subDepartments", { count: children.length })
      : "",
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <Screen
      testID="department-page"
      overlay={<Snackbar message={message} onDismiss={() => setMessage("")} />}
    >
      <PageHeader icon={Network} title={department.name} subtitle={counts || undefined}>
        {department.code ? <Chip label={department.code} /> : null}
        {department.is_active ? null : <StatusPill label={t("inactiveLabel")} tone="neutral" />}
      </PageHeader>

      <ErrorText testID="department-action-error">{actionError}</ErrorText>
      {admin.manageDepartments && department.can_manage === true ? (
        <View style={styles.actions}>
          {department.is_active ? (
            <>
              <View style={styles.action}>
                <Button
                  label={t("edit")}
                  icon={Pencil}
                  kind="outlined"
                  onPress={() =>
                    router.push({ pathname: "/department/edit", params: { id: department.id } })
                  }
                  testID="edit-department"
                />
              </View>
              <View style={styles.action}>
                <Button
                  label={t("addSubDepartment")}
                  icon={Plus}
                  kind="outlined"
                  onPress={() =>
                    router.push({ pathname: "/department/new", params: { parent: department.id } })
                  }
                  testID="add-sub-department"
                />
              </View>
            </>
          ) : null}
        </View>
      ) : null}

      {parent || head || headId ? (
        <SectionCard padded={false}>
          <ListGroup>
            {parent ? (
              <ListRow
                icon={Workflow}
                title={t("parentDepartment")}
                value={parent.name}
                onPress={() =>
                  router.push({ pathname: "/department/[id]", params: { id: parent.id } })
                }
                testID="department-parent"
              />
            ) : null}
            {head ? (
              <PersonRow
                id={head.id}
                name={head.full_name}
                detail={`${t("departmentHead")} · ${head.job_title || head.employee_code}`}
                onPress={() => router.push({ pathname: "/employee/[id]", params: { id: head.id } })}
                testID={`department-head-${head.employee_code}`}
              />
            ) : null}
          </ListGroup>
        </SectionCard>
      ) : null}

      {children.length ? (
        <SectionCard title={t("subDepartmentsTitle")} padded={false}>
          <ListGroup>
            {children.map((child) => (
              <ListRow
                key={child.id}
                icon={Network}
                title={child.name}
                onPress={() =>
                  router.push({ pathname: "/department/[id]", params: { id: child.id } })
                }
                testID={`subdepartment-${child.code || child.id}`}
              />
            ))}
          </ListGroup>
        </SectionCard>
      ) : null}

      {access.directory ? (
        <PeopleList
          filter={{ department: department.id, include_sub_departments: true }}
          testIDPrefix="department"
          onCount={setPeople}
        />
      ) : (
        <Notice>{t("peopleHidden")}</Notice>
      )}
      {admin.manageDepartments && department.can_manage === true ? (
        <SectionCard padded={false}>
          {department.is_active ? (
            <ListRow
              icon={PowerOff}
              title={t("deactivate")}
              danger
              onPress={() => void setActive(false)}
              testID="deactivate-department"
            />
          ) : (
            <ListRow
              icon={Power}
              title={t("reactivate")}
              onPress={() => void setActive(true)}
              testID="reactivate-department"
            />
          )}
        </SectionCard>
      ) : null}
      <ConfirmDialog
        visible={confirming}
        danger
        title={t("deactivateDepartmentTitle", { name: department.name })}
        body={t("confirmDeactivate")}
        confirmLabel={t("deactivate")}
        busy={busy}
        onCancel={() => setConfirming(false)}
        onConfirm={() => void setActive(false, true)}
        testID="confirm-deactivate-department"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: "row", gap: space.md },
  action: { flex: 1 },
});
