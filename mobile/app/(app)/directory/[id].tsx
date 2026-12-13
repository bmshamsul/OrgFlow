import { employeesGet, type Employee } from "@orgflow/api-client";
import { useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";

import { t } from "../../../src/strings";
import { Body, Loading, Row, Screen, Title } from "../../../src/ui";

/** Read-only employee detail. The server returns only fields the caller may see and 404 for
 * employees outside the caller's scope. */
export default function EmployeeDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [employee, setEmployee] = useState<Employee | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    let active = true;
    employeesGet({ path: { employee_id: String(id) } })
      .then((result) => {
        if (!active) return;
        if (result.data) setEmployee(result.data);
        else setMissing(true);
      })
      .catch(() => active && setMissing(true));
    return () => {
      active = false;
    };
  }, [id]);

  if (missing) {
    return (
      <Screen>
        <Body testID="employee-missing">{t("notFound")}</Body>
      </Screen>
    );
  }
  if (!employee) return <Loading />;
  return (
    <Screen>
      <Title>{employee.full_name}</Title>
      <Row label={t("jobTitle")} value={employee.job_title} />
      <Row label={t("employeeCode")} value={employee.employee_code} />
      <Row label={t("department")} value={employee.department?.name} />
      <Row label={t("branch")} value={employee.branch?.name} />
      <Row label={t("manager")} value={employee.manager?.full_name} />
      <Row label={t("workEmail")} value={employee.work_email} />
      <Row label={t("workPhone")} value={employee.work_phone} />
      <Row label={t("status")} value={employee.status} />
    </Screen>
  );
}
