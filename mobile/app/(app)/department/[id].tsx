import {
  departmentsGet,
  departmentsList,
  employeesGet,
  type Department,
} from "@orgflow/api-client";
import type { Employee } from "@orgflow/api-client";
import { Network, Workflow } from "lucide-react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";

import { PeopleList } from "../../../src/PeopleList";
import { accessFor } from "../../../src/navigation";
import { useSession } from "../../../src/SessionContext";
import { t } from "../../../src/strings";
import {
  Chip,
  EmptyState,
  ListGroup,
  ListRow,
  Notice,
  PageHeader,
  PersonRow,
  Screen,
  SectionCard,
  Skeleton,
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
  }, [id]);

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
    <Screen testID="department-page">
      <PageHeader icon={Network} title={department.name} subtitle={counts || undefined}>
        {department.code ? <Chip label={department.code} /> : null}
        {department.is_active ? null : <StatusPill label={t("inactiveLabel")} tone="neutral" />}
      </PageHeader>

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
    </Screen>
  );
}
