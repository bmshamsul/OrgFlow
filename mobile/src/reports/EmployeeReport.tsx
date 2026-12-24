/** RPT-01 on the phone: headcount, joiners and leavers by department, branch, job title and
 * employment type, for the people the person's report access covers. */
import { orgToday } from "../orgDate";
import { FileBarChart } from "lucide-react-native";
import { useState } from "react";
import { Share } from "react-native";

import { errorText, useLoad } from "../admin/api";
import { branchOptions, departmentOptions, useBranches, useDepartments } from "../admin/data";
import { useSession } from "../SessionContext";
import { t, type MessageKey } from "../strings";
import {
  Button,
  DateField,
  EmptyState,
  ErrorText,
  ListGroup,
  ListRow,
  Picker,
  PickerField,
  Screen,
  SectionCard,
  SegmentedControl,
  SkeletonRows,
  StatStrip,
} from "../ui";
import { exportEmployeeReport, loadEmployeeReport, type EmployeeFilters } from "./api";
import { nowMonth } from "./model";

const LABELS: Record<string, MessageKey> = {
  department: "rptGroupDepartment",
  branch: "rptGroupBranch",
  job_title: "rptGroupJobTitle",
  employment_type: "rptGroupEmploymentType",
};

export function EmployeeReport() {
  const { me } = useSession();
  const today = orgToday(me);
  const year = nowMonth(me?.organization?.timezone).slice(0, 4);
  const [from, setFrom] = useState(`${year}-01-01`);
  const [to, setTo] = useState(today);
  const [department, setDepartment] = useState("");
  const [branch, setBranch] = useState("");
  const [employmentType, setEmploymentType] = useState("");
  const [group, setGroup] = useState("department");
  const [picking, setPicking] = useState<"department" | "branch" | "type" | null>(null);
  const [error, setError] = useState("");
  const departments = useDepartments();
  const branches = useBranches();
  const valid = Boolean(from && to && from <= to);
  const filters: EmployeeFilters = { from, to, department, branch, employmentType };
  const loaded = useLoad(
    () => loadEmployeeReport(filters),
    `${from}|${to}|${department}|${branch}|${employmentType}`,
    valid,
  );
  const data = loaded.data;
  const dimensions = data?.dimensions ?? [];
  const active = dimensions.some((d) => d.key === group) ? group : "department";
  const rows = data?.groups[active] ?? [];
  const types = (data?.groups["employment_type"] ?? []).filter((r) => r.key !== "");
  const hasType = dimensions.some((d) => d.key === "employment_type");
  const label = (key: string, fallback: string) =>
    LABELS[key] ? t(LABELS[key] as MessageKey) : fallback;
  const nameOf = (id: string, options: { key: string; label: string }[]) =>
    options.find((o) => o.key === id)?.label ?? "";
  const departmentChoices = departmentOptions(departments.data);
  const branchChoices = branchOptions(branches.data);

  async function share() {
    setError("");
    const result = await exportEmployeeReport(filters, active);
    if (!result.ok || typeof result.data !== "string") {
      setError(result.ok ? t("rptShareFailed") : errorText(result));
      return;
    }
    try {
      await Share.share({ message: result.data, title: `employees-by-${active}.csv` });
    } catch {
      setError(t("rptShareFailed"));
    }
  }

  return (
    <Screen testID="employee-report" refreshing={false} onRefresh={loaded.reload}>
      <DateField label={t("rptFrom")} value={from} onChange={setFrom} testID="report-from" />
      <DateField
        label={t("rptTo")}
        value={to}
        onChange={setTo}
        error={from && to && to < from ? t("rptEndBeforeStart") : undefined}
        testID="report-to"
      />
      <PickerField
        label={t("department")}
        value={nameOf(department, departmentChoices)}
        placeholder={t("allDepartments")}
        onPress={() => setPicking("department")}
        testID="report-department"
      />
      <PickerField
        label={t("branch")}
        value={nameOf(branch, branchChoices)}
        placeholder={t("allBranches")}
        onPress={() => setPicking("branch")}
        testID="report-branch"
      />
      {hasType ? (
        <PickerField
          label={t("rptEmploymentType")}
          value={types.find((r) => r.key === employmentType)?.label ?? ""}
          placeholder={t("rptAllTypes")}
          onPress={() => setPicking("type")}
          testID="report-type"
        />
      ) : null}
      <Picker
        visible={picking === "department"}
        title={t("department")}
        options={departmentChoices}
        selected={department || null}
        clearLabel={t("allDepartments")}
        onClose={() => setPicking(null)}
        onSelect={(key) => {
          setPicking(null);
          setDepartment(key ?? "");
        }}
      />
      <Picker
        visible={picking === "branch"}
        title={t("branch")}
        options={branchChoices}
        selected={branch || null}
        clearLabel={t("allBranches")}
        onClose={() => setPicking(null)}
        onSelect={(key) => {
          setPicking(null);
          setBranch(key ?? "");
        }}
      />
      <Picker
        visible={picking === "type"}
        title={t("rptEmploymentType")}
        options={types.map((r) => ({ key: r.key, label: r.label }))}
        selected={employmentType || null}
        clearLabel={t("rptAllTypes")}
        onClose={() => setPicking(null)}
        onSelect={(key) => {
          setPicking(null);
          setEmploymentType(key ?? "");
        }}
      />

      {loaded.loading && !data ? (
        <SkeletonRows count={4} />
      ) : loaded.failed && !data ? (
        <>
          <ErrorText>{t("loadFailed")}</ErrorText>
          <Button label={t("retry")} kind="outlined" onPress={loaded.reload} />
        </>
      ) : data ? (
        <>
          <StatStrip
            testID="report-totals"
            stats={[
              { key: "headcount", label: t("rptHeadcount"), value: data.totals.headcount },
              { key: "joiners", label: t("rptJoiners"), value: data.totals.joiners },
              { key: "leavers", label: t("rptLeavers"), value: data.totals.leavers },
            ]}
          />
          <SegmentedControl
            value={active}
            onChange={setGroup}
            segments={dimensions.map((d) => ({
              key: d.key,
              label: label(d.key, d.label),
              testID: `report-group-${d.key}`,
            }))}
          />
          {rows.length === 0 ? (
            <EmptyState icon={FileBarChart} title={t("rptEmpEmpty")} testID="report-empty" />
          ) : (
            <SectionCard padded={false} testID="report-rows">
              <ListGroup>
                {rows.map((row) => (
                  <ListRow
                    key={row.key || row.label}
                    title={row.label}
                    subtitle={t("rptEmpRow", {
                      headcount: row.headcount,
                      joiners: row.joiners,
                      leavers: row.leavers,
                    })}
                    chevron={false}
                    testID={`report-row-${row.key || row.label}`}
                  />
                ))}
              </ListGroup>
            </SectionCard>
          )}
        </>
      ) : null}
      <ErrorText testID="report-error">{error}</ErrorText>
      <Button
        label={t("rptShareCsv")}
        kind="tonal"
        disabled={!valid}
        onPress={() => void share()}
        testID="report-share"
      />
    </Screen>
  );
}
