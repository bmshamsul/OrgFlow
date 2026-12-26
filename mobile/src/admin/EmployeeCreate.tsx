/** Add employee, three steps (web Employees.tsx, new behaviour):
 * 1 Personal: name and the person's own email and phone. 2 Job and placement: automatic code,
 * title, work contact, start date, branch, department, reports to and dotted-line manager.
 * 3 OrgFlow access (optional): an account linked to the employee with an access level. */
import {
  employeesCreate,
  employeesList,
  hrEmployeeValuesUpdate,
  hrValuesValidate,
  roleAssignmentsCreate,
  usersCreate,
  type Branch,
  type Department,
  type Employee,
} from "@orgflow/api-client";
import { CircleCheck } from "lucide-react-native";
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { hrAccess } from "../hr/access";
import { hrCall, loadDefinitions } from "../hr/api";
import { DynamicField } from "../hr/DynamicField";
import {
  draftOf,
  isBlank,
  payloadOf,
  valueErrors,
  type Draft as HrDraft,
  type FieldDef,
  type SectionDef,
} from "../hr/model";
import { useSession } from "../SessionContext";
import { useReferenceData } from "../referenceData";
import { t } from "../strings";
import { space, useTheme } from "../theme";
import {
  Body,
  Button,
  DateField,
  ErrorText,
  Notice,
  OneTimePassword,
  Picker,
  PickerField,
  PhoneField,
  Screen,
  SectionCard,
  Snackbar,
  StepActions,
  Stepper,
  SwitchRow,
  TextField,
} from "../ui";
import {
  call,
  errorText,
  fieldErrors,
  stepOfError,
  useLoad,
  type Outcome as ApiOutcome,
} from "./api";
import {
  branchOptions,
  departmentOptions,
  useBranches,
  useDepartments,
  useManagerSuggestions,
  useRoles,
} from "./data";
import { EmployeeCodeField, JobTitleField } from "./fields";
import { levelOptions, useSensitiveLevels } from "./levels";
import { adminAccess } from "./permissions";
import {
  reachableStep,
  validateAccess,
  validateJob,
  validatePersonal,
  type Issues,
} from "./stepValidation";
import { PersonPicker, suggestionsOf, type PersonRef, type Suggestion } from "./PersonPicker";
import { QuickBranchSheet, QuickDepartmentSheet } from "./QuickCreate";

type Draft = {
  first_name: string;
  last_name: string;
  personal_email: string;
  personal_phone: string;
  work_email: string;
  work_phone: string;
  employee_code: string;
  job_title: string;
  joined_on: string;
};

const STEP_FIELDS: Record<number, string[]> = {
  1: ["first_name", "last_name", "personal_email", "personal_phone"],
  2: [
    "employee_code",
    "job_title",
    "work_email",
    "work_phone",
    "joined_on",
    "department_id",
    "branch_id",
    "manager_id",
    "dotted_line_manager_id",
  ],
};

type Outcome = {
  employee: Employee;
  account?: { email: string; password: string };
  accessError?: string;
  levelError?: string;
  /** The HR details could not be saved after the employee was created. */
  hrError?: string;
};

/** The HR section whose fields are asked with the job details; every other section goes with the
 * personal details. */
const EMPLOYMENT_SECTION = "employment";

export default function EmployeeCreate() {
  const [run, setRun] = useState(0);
  return <Flow key={run} onAnother={() => setRun((n) => n + 1)} />;
}

function Flow({ onAnother }: { onAnother: () => void }) {
  const theme = useTheme();
  const { me } = useSession();
  const access = adminAccess(me);
  const reference = useReferenceData();
  const departments = useDepartments();
  const branches = useBranches();
  const mayGiveAccess = access.createAccount && access.assignLevel;
  const roles = useRoles(mayGiveAccess);
  const lockedLevels = useSensitiveLevels(roles.data, me);
  const total = mayGiveAccess ? 3 : 2;
  // HR fields marked "ask when adding an employee" (configured by the administrator).
  const hrOn = hrAccess(me).updateProfile;
  const hrDefinitions = useLoad(() => loadDefinitions({ onboarding: true }), "hr-onboarding", hrOn);
  const hrFields: FieldDef[] = hrOn ? (hrDefinitions.data?.fields ?? []) : [];
  const hrSections: SectionDef[] = hrDefinitions.data?.sections ?? [];
  const [hrDrafts, setHrDrafts] = useState<Record<string, HrDraft>>({});
  const [hrProblem, setHrProblem] = useState<Record<string, string>>({});
  const [uploading, setUploading] = useState(false);
  const sectionKeyOf = (field: FieldDef) =>
    hrSections.find((x) => x.id === field.section_id)?.key ?? "";
  const stepOfField = (field: FieldDef) => (sectionKeyOf(field) === EMPLOYMENT_SECTION ? 2 : 1);
  const hrDraftOf = (field: FieldDef): HrDraft => hrDrafts[field.key] ?? draftOf(field, null);

  const [step, setStep] = useState(1);
  const [reached, setReached] = useState(1);
  const [draft, setDraft] = useState<Draft>({
    first_name: "",
    last_name: "",
    personal_email: "",
    personal_phone: "",
    work_email: "",
    work_phone: "",
    employee_code: "",
    job_title: "",
    joined_on: "",
  });
  const [manualCode, setManualCode] = useState(false);
  const [branch, setBranch] = useState("");
  const [department, setDepartment] = useState("");
  const [manager, setManager] = useState<PersonRef | null>(null);
  const [dotted, setDotted] = useState<PersonRef | null>(null);
  const touched = useRef({ manager: false, dotted: false });
  const [giveAccess, setGiveAccess] = useState(true);
  const [accessEmail, setAccessEmail] = useState<string | null>(null);
  const [roleId, setRoleId] = useState("");
  const [pick, setPick] = useState<"branch" | "department" | "role" | null>(null);
  const [quick, setQuick] = useState<{ kind: "branch" | "department"; name: string } | null>(null);
  const [problem, setProblem] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<ApiOutcome<unknown> | null>(null);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [message, setMessage] = useState("");
  const [issued, setIssued] = useState(true);

  const set = (key: keyof Draft, value: string) => {
    setDraft((d) => ({ ...d, [key]: value }));
    clearProblem(key);
  };
  const clearProblem = (...keys: string[]) =>
    setProblem((p) => {
      if (!keys.some((k) => k in p)) return p;
      const rest = { ...p };
      for (const k of keys) delete rest[k];
      return rest;
    });
  const fields = fieldErrors(failure);
  const fieldMsg = (field: string) => problem[field] ?? fields[field];
  const labels = [t("stepPersonal"), t("stepJob"), ...(mayGiveAccess ? [t("stepAccess")] : [])];
  const branchRow = branches.data?.find((b) => b.id === branch);
  const departmentRow = departments.data?.find((d) => d.id === department);
  const email = accessEmail ?? (draft.work_email || draft.personal_email);
  const defaultRole = roles.data?.find((r) => r.is_active && r.name.toLowerCase() === "employee");
  const chosenRole = roleId || defaultRole?.id || "";
  const roleName = roles.data?.find((r) => r.id === chosenRole)?.name;

  // Hierarchy suggestions: the recommended manager and dotted-line manager are filled in until the
  // user chooses one themselves; a choice is never overwritten.
  const suggested = useManagerSuggestions(department, branch);
  const line = suggestionsOf(suggested.data?.line);
  const dottedLine = suggestionsOf(suggested.data?.dotted_line);
  useEffect(() => {
    const data = suggested.data;
    if (!data) return;
    const find = (id: string | null | undefined, list: Suggestion[]): PersonRef | null => {
      const hit = list.find((s) => s.person.id === id)?.person;
      return hit
        ? { id: hit.id, full_name: hit.full_name, employee_code: hit.employee_code }
        : null;
    };
    const rec = data.recommended;
    if (!touched.current.manager) setManager(find(rec?.manager_id, suggestionsOf(data.line)));
    if (!touched.current.dotted)
      setDotted(find(rec?.dotted_line_manager_id, suggestionsOf(data.dotted_line)));
  }, [suggested.data]);

  const renderHr = (stepNumber: number) =>
    hrSections
      .filter((section) =>
        hrFields.some((f) => f.section_id === section.id && stepOfField(f) === stepNumber),
      )
      .map((section) => (
        <SectionCard key={section.id} title={section.name} testID={`hr-onboarding-${section.key}`}>
          <View style={styles.form}>
            {hrFields
              .filter((f) => f.section_id === section.id)
              .map((f) => (
                <DynamicField
                  key={f.id}
                  field={f}
                  value={hrDraftOf(f)}
                  onChange={(value) => {
                    setHrDrafts((d) => ({ ...d, [f.key]: value }));
                    setHrProblem((p) => ({ ...p, [f.key]: "" }));
                  }}
                  error={hrProblem[f.key] || undefined}
                  reference={reference}
                  defaultCountry={branchRow?.country}
                  onBusy={setUploading}
                />
              ))}
          </View>
        </SectionCard>
      ));

  /** What is missing or malformed on one step: the server's rules for its fields. */
  function issuesFor(n: number): { issues: Issues; hr: Record<string, string> } {
    const hr: Record<string, string> = {};
    for (const field of hrFields)
      if (stepOfField(field) === n && field.required && isBlank(hrDraftOf(field)))
        hr[field.key] = t("hrRequiredHere");
    let issues: Issues = {};
    if (n === 1) issues = validatePersonal(draft);
    else if (n === 2) issues = validateJob(draft, { department, branch, manualCode });
    else if (n === 3)
      issues = validateAccess({ give: mayGiveAccess && giveAccess, email, roleId: chosenRole });
    return { issues, hr };
  }
  const stepValid = Array.from({ length: total }, (_, i) => {
    const { issues, hr } = issuesFor(i + 1);
    return Object.keys(issues).length === 0 && Object.keys(hr).length === 0;
  });

  /** Shows the problems of step ``n``; true when there are none. */
  function showIssues(n: number, extra: Issues = {}): boolean {
    const { issues, hr } = issuesFor(n);
    setProblem({ ...issues, ...extra });
    setHrProblem((p) => ({ ...p, ...hr }));
    return Object.keys(issues).length + Object.keys(hr).length + Object.keys(extra).length === 0;
  }

  const moveTo = (target: number) => {
    setStep(target);
    setReached((r) => Math.max(r, target));
  };

  /** The step list: forward only up to the first step that is not valid yet. */
  function goTo(target: number) {
    if (target === step) return;
    if (target < step) {
      setProblem({});
      setStep(target);
      return;
    }
    const dest = reachableStep(target, stepValid);
    moveTo(dest);
    if (dest < target) showIssues(dest);
    else setProblem({});
  }

  /** A code typed by hand must not be in use already (also among former employees). */
  async function jobExtras(): Promise<Issues> {
    const code = draft.employee_code.trim();
    if (!manualCode || !code || issuesFor(2).issues.employee_code) return {};
    const found = await call(
      employeesList({ query: { q: code.toLowerCase(), status: "all", page_size: 10 } }),
    );
    if (!found.ok) return {}; // the server still refuses a duplicate when the employee is saved
    const taken = found.data.results.some(
      (e) => e.employee_code.toLowerCase() === code.toLowerCase(),
    );
    return taken ? { employee_code: t("codeInUse") } : {};
  }

  /** The values to send for the HR fields, empty ones left out. */
  function hrValues(): Record<string, unknown> {
    const values: Record<string, unknown> = {};
    for (const field of hrFields) {
      const value = payloadOf(field, hrDraftOf(field));
      if (value !== null) values[field.key] = value;
    }
    return values;
  }

  /** Asks the server to check the HR values without saving anything (dry run). Only problems of
   * the fields shown up to ``upTo`` are kept: fields of later steps are not filled in yet. Returns
   * the first step with a problem, or null. */
  async function checkHr(upTo: number): Promise<number | null> {
    if (hrFields.length === 0) return null;
    const result = await hrCall<unknown>(
      hrValuesValidate({ body: { values: hrValues(), onboarding: true } }),
    );
    if (result.ok) {
      setHrProblem({});
      return null;
    }
    const found = valueErrors(fieldErrors(result));
    if (Object.keys(found).length === 0) {
      setFailure(result);
      return upTo;
    }
    const shown: Record<string, string> = {};
    let first: number | null = null;
    for (const field of hrFields) {
      const message = found[field.key];
      const where = stepOfField(field);
      if (!message || where > upTo) continue;
      shown[field.key] = message;
      if (first === null || where < first) first = where;
    }
    setHrProblem(shown);
    return first;
  }

  async function next() {
    setBusy(true);
    const extra = step === 2 ? await jobExtras() : {};
    setBusy(false);
    if (!showIssues(step, extra)) return;
    setFailure(null);
    if (hrFields.length) {
      setBusy(true);
      const bad = await checkHr(step);
      setBusy(false);
      if (bad !== null) {
        setStep(bad);
        return;
      }
    }
    moveTo(step + 1);
  }

  async function submit() {
    // Every step must still be valid (a step may have been changed after it was passed).
    const firstBad = stepValid.findIndex((ok) => !ok);
    if (firstBad >= 0) {
      moveTo(firstBad + 1);
      showIssues(firstBad + 1);
      return;
    }
    setBusy(true);
    const extra = await jobExtras();
    if (Object.keys(extra).length > 0) {
      setBusy(false);
      moveTo(2);
      showIssues(2, extra);
      return;
    }
    setProblem({});
    setFailure(null);
    // Check the HR details first: the employee is not created when they are invalid.
    const bad = await checkHr(2);
    if (bad !== null) {
      setStep(bad);
      setBusy(false);
      return;
    }
    const created = await call(
      employeesCreate({
        body: {
          first_name: draft.first_name.trim(),
          last_name: draft.last_name.trim(),
          personal_email: draft.personal_email.trim(),
          personal_phone: draft.personal_phone,
          work_email: draft.work_email.trim(),
          work_phone: draft.work_phone,
          job_title: draft.job_title.trim(),
          joined_on: draft.joined_on || null,
          // No code: the server assigns the next one of the sequence.
          employee_code: manualCode ? draft.employee_code.trim() || undefined : undefined,
          department_id: department,
          branch_id: branch,
          manager_id: manager?.id ?? null,
          dotted_line_manager_id: dotted?.id ?? null,
        },
      }),
    );
    if (!created.ok) {
      setFailure(created);
      const back = stepOfError(created, STEP_FIELDS);
      if (back) moveTo(back);
      setBusy(false);
      return;
    }
    const result: Outcome = { employee: created.data };
    const hrSend = hrValues();
    if (hrOn && Object.keys(hrSend).length) {
      const saved = await hrCall<unknown>(
        hrEmployeeValuesUpdate({
          path: { employee_id: created.data.id },
          body: { values: hrSend, onboarding: true },
        }),
      );
      if (!saved.ok) result.hrError = errorText(saved);
    }
    if (mayGiveAccess && giveAccess) {
      const made = await call(
        usersCreate({
          body: {
            email: email.trim(),
            display_name: created.data.full_name,
            employee_id: created.data.id,
          },
        }),
      );
      if (made.ok) {
        result.account = { email: made.data.user.email, password: made.data.temporary_password };
        const level = await call(
          roleAssignmentsCreate({ body: { user_id: made.data.user.id, role_id: chosenRole } }),
        );
        if (!level.ok) result.levelError = errorText(level);
      } else result.accessError = errorText(made);
    }
    setMessage(t("employeeCreated"));
    setOutcome(result);
    setBusy(false);
  }

  if (outcome) {
    const { employee, account } = outcome;
    return (
      <Screen
        testID="employee-created"
        overlay={<Snackbar message={message} onDismiss={() => setMessage("")} />}
      >
        <Body testID="created-title">{t("employeeAdded", { name: employee.full_name })}</Body>
        <SectionCard>
          <View style={styles.result}>
            <CircleCheck size={20} strokeWidth={1.75} color={theme.success} />
            <Body>{t("employeeCreated")}</Body>
          </View>
          {account ? (
            <View style={styles.result}>
              <CircleCheck size={20} strokeWidth={1.75} color={theme.success} />
              <Body>{t("accountCreatedFor", { email: account.email })}</Body>
            </View>
          ) : null}
        </SectionCard>
        {outcome.hrError ? (
          <Notice testID="hr-not-saved">
            {`${t("hrDetailsNotSaved")}. ${t("hrDetailsNotSavedBody", { reason: outcome.hrError })}`}
          </Notice>
        ) : null}
        {outcome.accessError ? (
          <Notice>{`${t("accessNotCreated")}. ${t("accessNotCreatedBody", { reason: outcome.accessError })}`}</Notice>
        ) : null}
        {outcome.levelError ? (
          <Notice>{`${t("accessLevelNotGiven")}. ${t("accessLevelNotGivenBody", { reason: outcome.levelError })}`}</Notice>
        ) : null}
        {account && issued ? (
          <OneTimePassword
            title={t("oneTimePassword")}
            password={account.password}
            email={account.email}
            onClose={() => setIssued(false)}
          />
        ) : null}
        <Button
          label={t("openProfile")}
          onPress={() =>
            router.replace({
              pathname: "/employee/[id]",
              params: { id: employee.id },
            })
          }
          testID="open-profile"
        />
        {outcome.accessError || outcome.levelError || outcome.hrError ? null : (
          <Button
            label={t("addAnother")}
            kind="outlined"
            onPress={onAnother}
            testID="add-another"
          />
        )}
      </Screen>
    );
  }

  return (
    <Screen
      testID="employee-create"
      overlay={<Snackbar message={message} onDismiss={() => setMessage("")} />}
    >
      <Stepper step={step} labels={labels} valid={stepValid} reached={reached} onSelect={goTo} />
      {failure && !failure.ok && Object.keys(fields).length === 0 ? (
        <ErrorText testID="create-error">{errorText(failure)}</ErrorText>
      ) : null}

      {step === 1 ? (
        <SectionCard title={t("sectionPersonal")}>
          <View style={styles.form}>
            <Body tone="secondary">{t("personalContactHelp")}</Body>
            <TextField
              label={t("firstName")}
              required
              value={draft.first_name}
              onChangeText={(v) => set("first_name", v)}
              autoCapitalize="words"
              error={fieldMsg("first_name")}
              testID="first-name"
            />
            <TextField
              label={t("lastName")}
              value={draft.last_name}
              onChangeText={(v) => set("last_name", v)}
              autoCapitalize="words"
              error={fieldMsg("last_name")}
              testID="last-name"
            />
            <TextField
              label={t("personalEmail")}
              value={draft.personal_email}
              onChangeText={(v) => set("personal_email", v)}
              keyboardType="email-address"
              autoCapitalize="none"
              error={fieldMsg("personal_email")}
              testID="personal-email"
            />
            <PhoneField
              label={t("personalPhone")}
              value={draft.personal_phone}
              onChange={(v) => set("personal_phone", v)}
              reference={reference}
              defaultCountry={branchRow?.country}
              error={fieldMsg("personal_phone")}
              testID="personal-phone"
            />
          </View>
        </SectionCard>
      ) : null}

      {step === 1 ? renderHr(1) : null}

      {step === 2 ? (
        <>
          <SectionCard title={t("sectionWork")}>
            <View style={styles.form}>
              <EmployeeCodeField
                value={draft.employee_code}
                manual={manualCode}
                onChange={(v) => set("employee_code", v)}
                onManualChange={setManualCode}
                error={fieldMsg("employee_code")}
              />
              <JobTitleField
                value={draft.job_title}
                onChange={(v) => set("job_title", v)}
                error={fieldMsg("job_title")}
              />
              <DateField
                label={t("joinedOn")}
                value={draft.joined_on}
                onChange={(v) => set("joined_on", v)}
                error={fieldMsg("joined_on")}
                testID="joined-on"
              />
              <Body tone="secondary">{t("workContactHelp")}</Body>
              <TextField
                label={t("workEmail")}
                value={draft.work_email}
                onChangeText={(v) => set("work_email", v)}
                keyboardType="email-address"
                autoCapitalize="none"
                error={fieldMsg("work_email")}
                testID="work-email"
              />
              <PhoneField
                label={t("workPhone")}
                value={draft.work_phone}
                onChange={(v) => set("work_phone", v)}
                reference={reference}
                defaultCountry={branchRow?.country}
                error={fieldMsg("work_phone")}
                testID="work-phone"
              />
            </View>
          </SectionCard>
          {renderHr(2)}
          <SectionCard title={t("sectionPlacement")}>
            <View style={styles.form}>
              <PickerField
                label={t("branch")}
                required
                value={branchRow?.name}
                placeholder={t("selectBranch")}
                onPress={() => setPick("branch")}
                error={fieldMsg("branch_id")}
                testID="branch-field"
              />
              <PickerField
                label={t("department")}
                required
                value={departmentRow?.name}
                placeholder={t("selectDepartment")}
                onPress={() => setPick("department")}
                error={fieldMsg("department_id")}
                testID="department-field"
              />
              <PersonPicker
                label={t("reportsTo")}
                value={manager}
                onChange={(p) => {
                  touched.current.manager = true;
                  setManager(p);
                }}
                suggestions={line}
                clearLabel={t("noManager")}
                error={fieldMsg("manager_id")}
                helper={department && branch ? t("managerSuggestHint") : t("managerNeedsPlacement")}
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
                clearLabel={t("noDottedLine")}
                error={fieldMsg("dotted_line_manager_id")}
                helper={t("dottedLineHelp")}
                placeholder={t("none")}
                testID="dotted-field"
              />
            </View>
          </SectionCard>
        </>
      ) : null}

      {step === 3 && mayGiveAccess ? (
        <SectionCard title={t("stepAccess")}>
          <View style={styles.form}>
            <SwitchRow
              label={t("giveAccessNow")}
              help={t("giveAccessNowHelp")}
              value={giveAccess}
              onChange={setGiveAccess}
              testID="give-access"
            />
            {giveAccess ? (
              <>
                <TextField
                  label={t("accountEmail")}
                  required
                  value={email}
                  onChangeText={(v) => {
                    setAccessEmail(v);
                    clearProblem("access_email");
                  }}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  helper={t("accessEmailHint")}
                  error={problem.access_email}
                  testID="access-email"
                />
                <PickerField
                  label={t("accessLevelPick")}
                  required
                  value={roleName}
                  placeholder={t("choose")}
                  helper={t("accessLevelPickHelp")}
                  onPress={() => setPick("role")}
                  error={problem.access_role}
                  testID="access-level"
                />
              </>
            ) : null}
          </View>
        </SectionCard>
      ) : null}

      <StepActions
        step={step}
        total={total}
        onBack={() => {
          setProblem({});
          setStep(step - 1);
        }}
        onNext={() => (step < total ? void next() : void submit())}
        onCancel={() => router.back()}
        finishLabel={t("addEmployeeFinish")}
        busy={busy || uploading}
      />

      <Picker
        visible={pick === "branch"}
        title={t("branch")}
        options={branchOptions(branches.data)}
        selected={branch || null}
        searchable
        loading={branches.loading}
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
          setBranch(key ?? "");
          clearProblem("branch_id");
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
        loading={departments.loading}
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
          setDepartment(key ?? "");
          clearProblem("department_id");
          setPick(null);
        }}
        testID="picker-department"
      />
      <Picker
        visible={pick === "role"}
        title={t("accessLevelPick")}
        options={levelOptions(roles.data, me, lockedLevels)}
        selected={chosenRole || null}
        onClose={() => setPick(null)}
        onSelect={(key) => {
          setRoleId(key ?? "");
          clearProblem("access_role");
          setPick(null);
        }}
        testID="picker-role"
      />
      <QuickBranchSheet
        visible={quick?.kind === "branch"}
        initialName={quick?.name ?? ""}
        reference={reference}
        onClose={() => setQuick(null)}
        onCreated={(created: Branch) => {
          setQuick(null);
          branches.reload();
          setBranch(created.id);
          setMessage(t("branchCreated"));
        }}
      />
      <QuickDepartmentSheet
        visible={quick?.kind === "department"}
        initialName={quick?.name ?? ""}
        departments={departments.data ?? []}
        mayTopLevel={access.departmentsEverywhere}
        onClose={() => setQuick(null)}
        onCreated={(created: Department) => {
          setQuick(null);
          departments.reload();
          setDepartment(created.id);
          setMessage(t("departmentCreated"));
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  form: { gap: space.md },
  result: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: space.xs },
});
