import { employeesGet, employeesList, type Employee } from "@orgflow/api-client";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";

import { t } from "../../../src/strings";
import { Body, Button, Loading, Row, Screen, Title } from "../../../src/ui";

/** Read-only employee detail. The server returns only fields the caller may see and 404 for
 * employees outside the caller's scope. */
export default function EmployeeDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [employee, setEmployee] = useState<Employee | null>(null);
  const [missing, setMissing] = useState(false);
  const [reports, setReports] = useState<Employee[] | null>(null);

  useEffect(() => {
    let active = true;
    employeesGet({ path: { employee_id: String(id) } })
      .then((result) => {
        if (!active) return;
        if (result.data) setEmployee(result.data);
        else setMissing(true);
      })
      .catch(() => active && setMissing(true));
    // Reporting line (ORG-06): only direct reports the caller may see are returned.
    employeesList({ query: { manager: String(id), page_size: 100 } })
      .then((result) => active && setReports(result.data?.results ?? []))
      .catch(() => active && setReports([]));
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
      <Title>{t("directReports")}</Title>
      {reports === null ? null : reports.length ? (
        reports.map((r) => (
          <Button
            key={r.id}
            label={r.full_name}
            kind="secondary"
            onPress={() => router.push({ pathname: "/directory/[id]", params: { id: r.id } })}
            testID={`report-${r.employee_code}`}
          />
        ))
      ) : (
        <Body testID="no-reports">{t("noDirectReports")}</Body>
      )}
    </Screen>
  );
}
