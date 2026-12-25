import {
  employeesDeactivate,
  employeesGet,
  employeesList,
  employeesReactivate,
  type Employee,
} from "@orgflow/api-client";
import {
  Briefcase,
  ArrowLeftRight,
  CalendarDays,
  Hash,
  Mail,
  MapPin,
  Network,
  Pencil,
  Phone,
  UserCheck,
  UserX,
} from "lucide-react-native";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Linking, Pressable, StyleSheet, View } from "react-native";

import { AccessTab } from "../../../src/admin/EmployeeAccess";
import { call, errorText, useLoad, type Outcome } from "../../../src/admin/api";
import { takeFlash } from "../../../src/admin/flash";
import { adminAccess, canFor } from "../../../src/admin/permissions";
import { PersonPicker, type PersonRef } from "../../../src/admin/PersonPicker";
import { callingCountries, formatPhone } from "../../../src/admin/phone";
import { useReferenceData } from "../../../src/referenceData";
import { capitalize, longDay } from "../../../src/format";
import { attendanceAccess, leaveAccess } from "../../../src/features";
import { hrAccess } from "../../../src/hr/access";
import { HrDocuments } from "../../../src/hr/Documents";
import { EmployeeEquipment } from "../../../src/hr/Equipment";
import { HrHistory } from "../../../src/hr/History";
import { HrNotes } from "../../../src/hr/Notes";
import { loadNoteRights } from "../../../src/hr/api";
import { EmployeeOnboarding } from "../../../src/hr/Onboarding";
import { EmployeeExit } from "../../../src/offboarding/Exit";
import { HrProfile } from "../../../src/hr/Profile";
import { EmployeeAttendance } from "../../../src/attendance/EmployeeAttendance";
import { payrollAccess } from "../../../src/payroll/access";
import { EmployeePay } from "../../../src/payroll/EmployeePay";
import { EmployeeLeave } from "../../../src/leave/EmployeeLeave";
import { accessFor } from "../../../src/navigation";
import { useSession } from "../../../src/SessionContext";
import { t } from "../../../src/strings";
import { space } from "../../../src/theme";
import {
  Avatar,
  Body,
  Button,
  Chip,
  ConfirmDialog,
  DateField,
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

type Tab =
  | "job"
  | "contact"
  | "hr"
  | "documents"
  | "equipment"
  | "history"
  | "notes"
  | "onboarding"
  | "exit"
  | "access"
  | "leave"
  | "attendance"
  | "pay";

/** Read-only employee profile in two tabs, Job and Contact. The server returns only fields the
 * caller may see and 404 for employees outside the caller's scope. */
export default function EmployeeDetail() {
  const { id, tab } = useLocalSearchParams<{ id: string; tab?: string }>();
  // Keyed so that opening another employee from this screen starts from a clean state.
  return <EmployeeView key={String(id)} id={String(id)} requestedTab={tab} />;
}

function EmployeeView({ id, requestedTab }: { id: string; requestedTab?: string }) {
  const { me } = useSession();
  const access = accessFor(me);
  const admin = adminAccess(me);
  const leave = leaveAccess(me);
  const hr = hrAccess(me);
  const attendance = attendanceAccess(me);
  const payroll = payrollAccess(me);
  const countries = callingCountries(useReferenceData());
  const [employee, setEmployee] = useState<Employee | null>(null);
  const [missing, setMissing] = useState(false);
  const [reports, setReports] = useState<Employee[] | null>(null);
  const [message, setMessage] = useState("");
  // Notes about this person: HR with the right or somebody above them (the server decides);
  // never your own record.
  const noteRights = useLoad(
    () => loadNoteRights(id),
    `note-rights-${id}`,
    hr.profiles && me?.employee?.id !== id,
  );
  // Which profile tabs this person may open for this record (the tab bar and the panels use the same map).
  const shown = {
    hr: hr.viewProfile && canFor(me, "hr.profile.view", id),
    documents: hr.viewDocuments && canFor(me, "hr.document.view", id),
    equipment: hr.viewEquipment && canFor(me, "hr.equipment.view", id),
    // Your own equipment list is always yours to see.
    ownEquipment: hr.selfEquipment && me?.employee?.id === id,
    history: hr.viewHistory && canFor(me, "hr.history.view", id),
    notes: Boolean(noteRights.data?.can_read),
    onboarding: hr.viewOnboarding && canFor(me, "hr.onboarding.view", id),
    exit: hr.exits && canFor(me, "hr.exit.manage", id),
    access: admin.viewAccess,
    leave: leave.viewBalances && canFor(me, "leave.balance.view", id),
    pay:
      (payroll.viewSalary && canFor(me, "payroll.salary.view", id)) ||
      (payroll.viewPayslips && canFor(me, "payroll.payslip.view", id)),
    attendance: attendance.team && canFor(me, "attendance.record.view", id),
  };
  // A link may name the tab to open (onboarding from a notification, documents from the expiring list).
  const [tab, setTab] = useState<Tab>(
    requestedTab === "onboarding" && shown.onboarding
      ? "onboarding"
      : requestedTab === "documents" && shown.documents
        ? "documents"
        : requestedTab === "attendance" && shown.attendance
          ? "attendance"
          : requestedTab === "pay" && shown.pay
            ? "pay"
            : "job",
  );
  const [nonce, setNonce] = useState(0);
  const [stopping, setStopping] = useState(false);
  const [leftOn, setLeftOn] = useState("");
  const [replacement, setReplacement] = useState<PersonRef | null>(null);
  const [askReplacement, setAskReplacement] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);
  const [statusError, setStatusError] = useState("");
  const first = useRef(true);

  // Back from a form: reload the profile and show what the form saved.
  useFocusEffect(
    useCallback(() => {
      const saved = takeFlash();
      if (saved) setMessage(saved);
      if (first.current) first.current = false;
      else setNonce((n) => n + 1);
    }, []),
  );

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
  }, [id, nonce]);

  async function setActive(active: boolean) {
    setStatusBusy(true);
    setStatusError("");
    let result: Outcome<Employee>;
    if (active) result = await call(employeesReactivate({ path: { employee_id: String(id) } }));
    else
      result = await call(
        employeesDeactivate({
          path: { employee_id: String(id) },
          body: { left_on: leftOn || null, replacement_manager_id: replacement?.id ?? null },
        }),
      );
    setStatusBusy(false);
    if (result.ok) {
      setStopping(false);
      setAskReplacement(false);
      setReplacement(null);
      setLeftOn("");
      setEmployee(result.data);
      setNonce((n) => n + 1);
      setMessage(active ? t("employeeReactivated") : t("employeeDeactivated"));
    } else {
      if (result.code === "DEPENDENCY_VIOLATION") setAskReplacement(true);
      setStatusError(errorText(result));
    }
  }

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
  // What the server allows for this person (same scope test as the write).
  const may = {
    edit: admin.editEmployee && employee.can_update === true,
    transfer: admin.transferEmployee && employee.can_transfer === true,
    deactivate: admin.deactivateEmployee && employee.can_deactivate === true,
  };
  const goDepartment = (departmentId: string) =>
    router.push({ pathname: "/department/[id]", params: { id: departmentId } });
  const goBranch = (branchId: string) =>
    router.push({ pathname: "/branch/[id]", params: { id: branchId } });
  const edit = (section: string) =>
    router.push({ pathname: "/employee/edit", params: { id: employee.id, section } });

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
        <Txt variant="caption" tone="muted" style={styles.center} testID="profile-code">
          {t("hmProfileCode", { code: employee.employee_code })}
        </Txt>
        {employee.manager ? (
          <Pressable
            accessibilityRole="link"
            onPress={() =>
              router.push({
                pathname: "/employee/[id]",
                params: { id: employee.manager?.id ?? "" },
              })
            }
            style={styles.reportsTo}
            testID="profile-reports-to"
          >
            <Txt variant="secondary" tone="primary">
              {t("hmProfileReportsTo", { name: employee.manager.full_name })}
            </Txt>
          </Pressable>
        ) : null}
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
          ...(shown.hr ? [{ key: "hr", label: t("hrTabHr"), testID: "tab-hr" }] : []),
          ...(shown.documents
            ? [{ key: "documents", label: t("hrTabDocuments"), testID: "tab-documents" }]
            : []),
          ...(shown.equipment || shown.ownEquipment
            ? [{ key: "equipment", label: t("hrEvTabEquipment"), testID: "tab-equipment" }]
            : []),
          ...(shown.history
            ? [{ key: "history", label: t("hrTabHistory"), testID: "tab-history" }]
            : []),
          ...(shown.onboarding
            ? [{ key: "onboarding", label: t("hrTabOnboarding"), testID: "tab-onboarding" }]
            : []),
          ...(shown.exit ? [{ key: "exit", label: t("exitTab"), testID: "tab-exit" }] : []),
          ...(shown.notes ? [{ key: "notes", label: t("hrTabNotes"), testID: "tab-notes" }] : []),
          ...(shown.access ? [{ key: "access", label: t("tabAccess"), testID: "tab-access" }] : []),
          ...(shown.leave ? [{ key: "leave", label: t("tabLeave"), testID: "tab-leave" }] : []),
          ...(shown.pay ? [{ key: "pay", label: t("payTabPay"), testID: "tab-pay" }] : []),
          ...(shown.attendance
            ? [{ key: "attendance", label: t("tabAttendance"), testID: "tab-attendance" }]
            : []),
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

          {active && (may.edit || may.transfer) ? (
            <View style={styles.actions}>
              {may.edit ? (
                <View style={styles.action}>
                  <Button
                    label={t("editJob")}
                    icon={Pencil}
                    kind="outlined"
                    onPress={() => edit("job")}
                    testID="edit-job"
                  />
                </View>
              ) : null}
              {may.transfer ? (
                <View style={styles.action}>
                  <Button
                    label={t("transfer")}
                    icon={ArrowLeftRight}
                    kind="outlined"
                    onPress={() => edit("transfer")}
                    testID="transfer"
                  />
                </View>
              ) : null}
            </View>
          ) : null}

          {employee.manager || employee.dotted_line_manager || (active && may.edit) ? (
            <SectionCard
              title={t("reportingLine")}
              padded={false}
              action={
                active && may.edit
                  ? {
                      label: t("change"),
                      onPress: () => edit("reporting"),
                      testID: "edit-reporting",
                    }
                  : undefined
              }
            >
              <ListGroup>
                {employee.manager ? (
                  <PersonRow
                    id={employee.manager.id}
                    name={employee.manager.full_name}
                    detail={`${t("reportsTo")} · ${employee.manager.employee_code}`}
                    onPress={() =>
                      router.push({
                        pathname: "/employee/[id]",
                        params: { id: employee.manager?.id ?? "" },
                      })
                    }
                    testID={`manager-${employee.manager.employee_code}`}
                  />
                ) : (
                  <ListRow title={t("reportsTo")} value={t("noManager")} testID="no-manager" />
                )}
                {employee.dotted_line_manager ? (
                  <PersonRow
                    id={employee.dotted_line_manager.id}
                    name={employee.dotted_line_manager.full_name}
                    detail={`${t("dottedLineManager")} · ${employee.dotted_line_manager.employee_code}`}
                    onPress={() =>
                      router.push({
                        pathname: "/employee/[id]",
                        params: { id: employee.dotted_line_manager?.id ?? "" },
                      })
                    }
                    testID={`dotted-${employee.dotted_line_manager.employee_code}`}
                  />
                ) : null}
              </ListGroup>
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

          {may.deactivate ? (
            <SectionCard padded={false}>
              {active ? (
                <ListRow
                  icon={UserX}
                  title={t("deactivate")}
                  subtitle={t("deactivateEmployeeHint")}
                  danger
                  onPress={() => {
                    setStatusError("");
                    setAskReplacement((employee.reports_count ?? 0) > 0);
                    setStopping(true);
                  }}
                  testID="deactivate-employee"
                />
              ) : (
                <ListRow
                  icon={UserCheck}
                  title={t("reactivate")}
                  onPress={() => void setActive(true)}
                  testID="reactivate-employee"
                />
              )}
            </SectionCard>
          ) : null}
        </>
      ) : tab === "hr" && shown.hr ? (
        <HrProfile
          employeeId={id}
          canSeePrivate={hr.viewPrivate}
          notify={setMessage}
          canRequest={hr.updateProfile && canFor(me, "hr.profile.update", id) && active}
          documentsOn={hr.documents}
        />
      ) : tab === "documents" && shown.documents ? (
        <HrDocuments
          employeeId={id}
          canManage={hr.manageDocuments && canFor(me, "hr.document.manage", id)}
          notify={setMessage}
        />
      ) : tab === "equipment" && (shown.equipment || shown.ownEquipment) ? (
        <EmployeeEquipment
          employeeId={shown.equipment ? id : null}
          canManage={hr.manageEquipment && canFor(me, "hr.equipment.manage", id)}
          canAdd={hr.manageEquipment && canFor(me, "hr.equipment.manage", id) && active}
          notify={setMessage}
        />
      ) : tab === "history" && shown.history ? (
        <HrHistory
          employeeId={id}
          canManage={hr.manageHistory && canFor(me, "hr.history.manage", id)}
          notify={setMessage}
        />
      ) : tab === "notes" && shown.notes ? (
        <HrNotes
          employeeId={id}
          personName={employee.full_name}
          canAdd={Boolean(noteRights.data?.can_add) && active}
          notify={setMessage}
        />
      ) : tab === "onboarding" && shown.onboarding ? (
        <EmployeeOnboarding
          employeeId={id}
          canManage={hr.manageOnboarding && canFor(me, "hr.onboarding.manage", id)}
          notify={setMessage}
        />
      ) : tab === "exit" && shown.exit ? (
        <EmployeeExit
          employeeId={id}
          canSeeChecklist={shown.onboarding}
          canManageChecklist={hr.manageOnboarding && canFor(me, "hr.onboarding.manage", id)}
          notify={setMessage}
        />
      ) : tab === "leave" && shown.leave ? (
        <EmployeeLeave employeeId={id} />
      ) : tab === "pay" && shown.pay ? (
        <EmployeePay employeeId={id} notify={setMessage} />
      ) : tab === "attendance" && shown.attendance ? (
        <EmployeeAttendance employee={employee} />
      ) : tab === "access" && shown.access ? (
        <AccessTab
          employee={employee}
          onChanged={() => setNonce((n) => n + 1)}
          notify={setMessage}
        />
      ) : (
        <>
          <SectionCard
            title={t("personalDetails")}
            padded={false}
            action={
              active && may.edit
                ? { label: t("edit"), onPress: () => edit("personal"), testID: "edit-personal" }
                : undefined
            }
          >
            <ListGroup>
              <ListRow title={t("firstName")} value={employee.first_name} />
              <ListRow title={t("lastName")} value={employee.last_name} />
              {employee.personal_email !== undefined ? (
                <ListRow
                  icon={Mail}
                  title={t("personalEmail")}
                  value={employee.personal_email}
                  onPress={
                    employee.personal_email
                      ? () => open(`mailto:${employee.personal_email}`)
                      : undefined
                  }
                  chevron={false}
                  testID="personal-email"
                />
              ) : null}
              {employee.personal_phone !== undefined ? (
                <ListRow
                  icon={Phone}
                  title={t("personalPhone")}
                  value={formatPhone(employee.personal_phone, countries)}
                  onPress={
                    employee.personal_phone
                      ? () => open(`tel:${employee.personal_phone?.replace(/\s+/g, "")}`)
                      : undefined
                  }
                  chevron={false}
                  testID="personal-phone"
                />
              ) : null}
            </ListGroup>
          </SectionCard>
          <SectionCard
            title={t("contactInformation")}
            padded={false}
            action={
              active && may.edit
                ? { label: t("edit"), onPress: () => edit("contact"), testID: "edit-contact" }
                : undefined
            }
          >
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
                value={formatPhone(employee.work_phone, countries)}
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
        </>
      )}

      <ConfirmDialog
        visible={stopping}
        danger
        title={t("deactivateEmployeeTitle", { name: employee.full_name })}
        body={askReplacement ? t("replacementManagerBody") : t("deactivateEmployeeBody")}
        confirmLabel={t("deactivate")}
        busy={statusBusy}
        error={statusError}
        confirmDisabled={askReplacement && !replacement}
        onCancel={() => {
          setStopping(false);
          setAskReplacement(false);
          setReplacement(null);
        }}
        onConfirm={() => void setActive(false)}
        testID="confirm-deactivate"
      >
        <DateField label={t("leftOn")} value={leftOn} onChange={setLeftOn} testID="left-on" />
        {askReplacement ? (
          <PersonPicker
            label={t("replacementManager")}
            value={replacement}
            onChange={setReplacement}
            exclude={employee.id}
            testID="replacement-field"
          />
        ) : null}
      </ConfirmDialog>
    </Screen>
  );
}

const styles = StyleSheet.create({
  reportsTo: { minHeight: 44, justifyContent: "center", alignItems: "center" },
  header: { alignItems: "center", gap: space.sm, paddingVertical: space.sm },
  center: { textAlign: "center" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm, justifyContent: "center" },
  actions: { flexDirection: "row", gap: space.md },
  action: { flex: 1 },
});
