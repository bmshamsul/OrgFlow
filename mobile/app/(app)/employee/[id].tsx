import { employeesGet, employeesList, type Employee } from "@orgflow/api-client";
import {
  Briefcase,
  CalendarDays,
  Hash,
  Mail,
  MapPin,
  Network,
  Phone,
  UserX,
} from "lucide-react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Linking, StyleSheet, View } from "react-native";

import { capitalize, longDay } from "../../../src/format";
import { accessFor } from "../../../src/navigation";
import { useSession } from "../../../src/SessionContext";
import { t } from "../../../src/strings";
import { space } from "../../../src/theme";
import {
  Avatar,
  Body,
  Button,
  Chip,
  EmptyState,
  ListGroup,
  ListRow,
  PersonRow,
  Screen,
  SectionCard,
  Skeleton,
  SkeletonRows,
  Snackbar,
  StatusPill,
  TabsBar,
  Txt,
} from "../../../src/ui";

type Tab = "job" | "contact";

/** Read-only employee profile in two tabs, Job and Contact. The server returns only fields the
 * caller may see and 404 for employees outside the caller's scope. */
export default function EmployeeDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  // Keyed so that opening another employee from this screen starts from a clean state.
  return <EmployeeView key={String(id)} id={String(id)} />;
}

function EmployeeView({ id }: { id: string }) {
  const { me } = useSession();
  const access = accessFor(me);
  const [employee, setEmployee] = useState<Employee | null>(null);
  const [missing, setMissing] = useState(false);
  const [reports, setReports] = useState<Employee[] | null>(null);
  const [message, setMessage] = useState("");
  const [tab, setTab] = useState<Tab>("job");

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

  function open(url: string) {
    Linking.openURL(url).catch(() => setMessage(t("noActionApp")));
  }

  if (missing) {
    return (
      <Screen centered>
        <EmptyState icon={UserX} title={t("notFound")} testID="employee-missing" />
      </Screen>
    );
  }
  if (!employee) {
    return (
      <Screen>
        <View style={styles.header}>
          <Skeleton width={80} height={80} round />
          <Skeleton width={180} height={22} />
          <Skeleton width={120} height={14} />
        </View>
        <SkeletonRows count={3} />
      </Screen>
    );
  }

  const active = employee.status === "active";
  const goDepartment = (departmentId: string) =>
    router.push({ pathname: "/department/[id]", params: { id: departmentId } });
  const goBranch = (branchId: string) =>
    router.push({ pathname: "/branch/[id]", params: { id: branchId } });

  return (
    <Screen
      overlay={<Snackbar message={message} onDismiss={() => setMessage("")} />}
      testID="employee-detail"
    >
      <View style={styles.header}>
        <Avatar name={employee.full_name} id={employee.id} size={80} />
        <Txt variant="pageTitle" style={styles.center} accessibilityRole="header">
          {employee.full_name}
        </Txt>
        {employee.job_title ? (
          <Txt variant="body" tone="secondary" style={styles.center}>
            {employee.job_title}
          </Txt>
        ) : null}
        <View style={styles.chips}>
          <StatusPill
            label={active ? t("active") : capitalize(employee.status)}
            tone={active ? "success" : "neutral"}
          />
          {employee.department ? <Chip icon={Network} label={employee.department.name} /> : null}
          {employee.branch ? <Chip icon={MapPin} label={employee.branch.name} /> : null}
        </View>
      </View>

      {employee.work_email || employee.work_phone ? (
        <View style={styles.actions}>
          {employee.work_email ? (
            <View style={styles.action}>
              <Button
                label={t("email")}
                icon={Mail}
                kind="tonal"
                onPress={() => open(`mailto:${employee.work_email}`)}
                testID="action-email"
              />
            </View>
          ) : null}
          {employee.work_phone ? (
            <View style={styles.action}>
              <Button
                label={t("call")}
                icon={Phone}
                kind="tonal"
                onPress={() => open(`tel:${employee.work_phone.replace(/\s+/g, "")}`)}
                testID="action-call"
              />
            </View>
          ) : null}
        </View>
      ) : null}

      <TabsBar
        value={tab}
        onChange={(key) => setTab(key as Tab)}
        tabs={[
          { key: "job", label: t("tabJob"), testID: "tab-job" },
          { key: "contact", label: t("tabContact"), testID: "tab-contact" },
        ]}
      />

      {tab === "job" ? (
        <>
          <SectionCard title={t("jobSection")} padded={false}>
            <ListGroup>
              <ListRow icon={Briefcase} title={t("jobTitle")} value={employee.job_title} />
              <ListRow icon={Hash} title={t("employeeCode")} value={employee.employee_code} />
              <ListRow
                icon={Network}
                title={t("department")}
                value={employee.department?.name}
                onPress={
                  employee.department && access.structure
                    ? () => goDepartment(employee.department?.id ?? "")
                    : undefined
                }
                testID="profile-department"
              />
              <ListRow
                icon={MapPin}
                title={t("branch")}
                value={employee.branch?.name}
                onPress={
                  employee.branch && access.structure
                    ? () => goBranch(employee.branch?.id ?? "")
                    : undefined
                }
                testID="profile-branch"
              />
              {employee.joined_on ? (
                <ListRow
                  icon={CalendarDays}
                  title={t("joined")}
                  value={longDay(employee.joined_on)}
                />
              ) : null}
            </ListGroup>
          </SectionCard>

          {employee.manager ? (
            <SectionCard title={t("reportsTo")} padded={false}>
              <PersonRow
                id={employee.manager.id}
                name={employee.manager.full_name}
                detail={employee.manager.employee_code}
                onPress={() =>
                  router.push({
                    pathname: "/employee/[id]",
                    params: { id: employee.manager?.id ?? "" },
                  })
                }
                testID={`manager-${employee.manager.employee_code}`}
              />
            </SectionCard>
          ) : null}

          <SectionCard
            title={t("directReportsCount", {
              count: employee.reports_count ?? reports?.length ?? 0,
            })}
            padded={reports !== null && reports.length === 0}
          >
            {reports === null ? (
              <SkeletonRows count={2} />
            ) : reports.length ? (
              <ListGroup>
                {reports.map((r) => (
                  <PersonRow
                    key={r.id}
                    id={r.id}
                    name={r.full_name}
                    detail={r.job_title || r.employee_code}
                    onPress={() =>
                      router.push({ pathname: "/employee/[id]", params: { id: r.id } })
                    }
                    testID={`report-${r.employee_code}`}
                  />
                ))}
              </ListGroup>
            ) : (
              <Body testID="no-reports" tone="secondary">
                {t("noDirectReports")}
              </Body>
            )}
          </SectionCard>
        </>
      ) : (
        <SectionCard title={t("contactInformation")} padded={false}>
          <ListGroup>
            <ListRow
              icon={Mail}
              title={t("workEmail")}
              value={employee.work_email}
              onPress={
                employee.work_email ? () => open(`mailto:${employee.work_email}`) : undefined
              }
              chevron={false}
              testID="contact-email"
            />
            <ListRow
              icon={Phone}
              title={t("workPhone")}
              value={employee.work_phone}
              onPress={
                employee.work_phone
                  ? () => open(`tel:${employee.work_phone.replace(/\s+/g, "")}`)
                  : undefined
              }
              chevron={false}
              testID="contact-phone"
            />
          </ListGroup>
        </SectionCard>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { alignItems: "center", gap: space.sm, paddingVertical: space.sm },
  center: { textAlign: "center" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm, justifyContent: "center" },
  actions: { flexDirection: "row", gap: space.md },
  action: { flex: 1 },
});
