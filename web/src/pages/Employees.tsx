import { useQueryPage, useQuerySearch, useQueryState } from "../queryState";
import {
  employeesCreate,
  hrEmployeeValuesUpdate,
  hrValuesValidate,
  employeesDeactivate,
  employeesGet,
  employeesList,
  employeesReactivate,
  employeesTransfer,
  employeesUpdate,
  roleAssignmentsCreate,
  usersCreate,
  type Employee,
} from "@orgflow/api-client";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeftRight,
  CircleCheck,
  Ellipsis,
  MapPin,
  Network,
  Pencil,
  UserCheck,
  UserPlus,
  UserRoundCheck,
  UserX,
  Users,
} from "lucide-react";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";

import { ApiError, call } from "../api";
import { Avatar, PersonCell } from "../components/Avatar";
import { Combobox } from "../components/Combobox";
import { ConfirmDialog } from "../components/Dialog";
import { EmployeeCodeField } from "../components/EmployeeCodeField";
import { JobTitleField } from "../components/JobTitleField";
import { EmployeePicker, type PersonRef } from "../components/EmployeePicker";
import {
  ManagerPicker,
  recommendedPerson,
  useManagerSuggestions,
} from "../components/ManagerPicker";
import { BranchSelect, DepartmentSelect } from "../components/OrgChoice";
import { OwnContactCard } from "../components/OwnContact";
import { PhoneField } from "../components/PhoneField";
import { Stepper } from "../components/Stepper";
import { focusFirstError } from "../components/formFocus";
import {
  reachableStep,
  validateAccess,
  validateJob,
  validatePersonal,
  type Issues,
} from "../stepValidation";
import { Menu, MenuItem } from "../components/Menu";
import { OneTimePassword } from "../components/OneTimePassword";
import { LeaveTab } from "../components/LeaveTab";
import { AttendanceTab } from "../components/AttendanceTab";
import { PayTab } from "../components/PayTab";
import { payrollOn } from "../payrollData";
import { EquipmentPanel } from "../components/HrEquipment";
import { NotesPanel, useNoteRights } from "../components/HrNotes";
import { DocumentsPanel, HistoryPanel, MyTasksPanel, OnboardingPanel } from "../components/HrTabs";
import { ExitPanel } from "../components/ExitPanel";
import { exitOn } from "../offboardingData";
import {
  HrCompletenessChip,
  HrFieldsBlock,
  HrProfileSections,
  useHrProfile,
} from "../components/HrSections";
import {
  CompletionCard,
  CompletionSummary,
  MissingDocuments,
  RequestsBanner,
  RequestsTab,
} from "../components/HrRequests";
import { Tabs } from "../components/Tabs";
import { useToast } from "../components/Toast";
import {
  ActivePill,
  Button,
  ButtonLink,
  Checkbox,
  Chip,
  DetailList,
  EmptyState,
  ErrorBanner,
  Loading,
  Notice,
  Page,
  Pager,
  SearchField,
  Segmented,
  SectionCard,
  SkeletonRows,
  TableWrap,
  TextField,
  fieldError,
  rowOpener,
} from "../components/ui";
import {
  branchOptions,
  departmentComboOptions,
  roleOptions,
  useBranches,
  useDepartments,
  useReferenceData,
  useRoles,
  useSensitiveLevels,
} from "../data";
import { formatDate } from "../format";
import {
  bySection,
  hrAllowed,
  hrOn,
  openItemCount,
  useMyRequests,
  isBlank,
  payloadValue,
  useOnboardingFields,
  type Draft as HrDraft,
  type DraftValue,
  type HrFieldDef,
} from "../hrData";
import { callingCountries, formatPhone } from "../phone";
import { attendanceOn } from "../attendanceData";
import { can, canFor, featureOn, isOwner, moduleOn } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { AccessTab } from "./EmployeeAccess";
import { NotFound } from "./Status";

const PAGE_SIZE = 25;

export function EmployeeList() {
  const { me } = useSession();
  const navigate = useNavigate();
  const departments = useDepartments();
  const branches = useBranches();
  const [q, setQ] = useQuerySearch("q");
  const [department, setDepartment] = useQueryState("department", "");
  const [subDepartmentsText, setSubDepartmentsText] = useQueryState("subs", "");
  const subDepartments = subDepartmentsText === "1";
  const setSubDepartments = (on: boolean) => setSubDepartmentsText(on ? "1" : "");
  const [branch, setBranch] = useQueryState("branch", "");
  const [status, setStatus] = useQueryState("status", "active");
  const [page, setPage] = useQueryPage();
  const query = useQuery({
    queryKey: ["employees", { q, department, subDepartments, branch, status, page }],
    queryFn: () =>
      call(
        employeesList({
          query: {
            q: q || undefined,
            department: department || undefined,
            include_sub_departments: department && subDepartments ? true : undefined,
            branch: branch || undefined,
            status,
            page,
            page_size: PAGE_SIZE,
          },
        }),
      ),
    placeholderData: keepPreviousData,
  });
  const reset = (apply: () => void) => {
    apply();
    setPage(1);
  };
  const filtered = Boolean(q || department || branch || status !== "active");
  const rows = query.data?.results ?? [];
  return (
    <Page
      title={t("people")}
      description={t("peopleDescription")}
      actions={
        can(me, "people.employee.create") ? (
          <ButtonLink kind="primary" icon={UserPlus} to="/employees/new">
            {t("newEmployee")}
          </ButtonLink>
        ) : undefined
      }
    >
      <SectionCard flush>
        <div className="toolbar" role="search">
          <SearchField
            label={t("search")}
            placeholder={t("searchEmployees")}
            value={q}
            onChange={(e) => reset(() => setQ(e.target.value))}
          />
          <Combobox
            className="toolbar-combo"
            label={t("department")}
            hideLabel
            placeholder={t("anyDepartment")}
            clearable
            value={department}
            onChange={(value) => reset(() => setDepartment(value))}
            options={departmentComboOptions(departments.data)}
          />
          <Combobox
            className="toolbar-combo"
            label={t("branch")}
            hideLabel
            placeholder={t("anyBranch")}
            clearable
            value={branch}
            onChange={(value) => reset(() => setBranch(value))}
            options={branchOptions(branches.data)}
          />
          <Segmented
            label={t("status")}
            name="status"
            value={status}
            onChange={(value) => reset(() => setStatus(value))}
            options={[
              { value: "active", label: t("active") },
              { value: "inactive", label: t("inactive") },
              { value: "all", label: t("all") },
            ]}
          />
          {department ? (
            <Checkbox
              label={t("includeSubDepartments")}
              checked={subDepartments}
              onChange={(e) => reset(() => setSubDepartments(e.target.checked))}
            />
          ) : null}
          <p className="toolbar-count" role="status">
            {query.data ? t("peopleCount", { count: query.data.count }) : ""}
          </p>
        </div>
        <ErrorBanner error={query.error} />
        <TableWrap label={t("people")}>
          <table className="data-table table-clickable">
            <thead>
              <tr>
                <th scope="col">{t("person")}</th>
                <th scope="col">{t("jobTitle")}</th>
                <th scope="col">{t("department")}</th>
                <th scope="col">{t("branch")}</th>
                <th scope="col">{t("manager")}</th>
                <th scope="col">{t("status")}</th>
              </tr>
            </thead>
            <tbody>
              {query.isPending ? <SkeletonRows columns={6} /> : null}
              {rows.map((e) => (
                <tr key={e.id} onClick={rowOpener(() => navigate(`/employees/${e.id}`))}>
                  <td>
                    <PersonCell
                      name={e.full_name}
                      seed={e.id}
                      size={40}
                      secondary={e.work_email}
                      link={<Link to={`/employees/${e.id}`}>{e.full_name}</Link>}
                    />
                  </td>
                  <td>{e.job_title || <span className="muted">—</span>}</td>
                  <td>
                    {e.department ? (
                      <Chip>{e.department.name}</Chip>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td>{e.branch?.name ?? <span className="muted">—</span>}</td>
                  <td>
                    {e.manager ? (
                      <span className="person person-inline">
                        <Avatar name={e.manager.full_name} seed={e.manager.id} size={24} />
                        {e.manager.full_name}
                      </span>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td>
                    <ActivePill active={e.status === "active"} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!query.isPending && rows.length === 0 ? (
            <EmptyState
              icon={Users}
              title={t("noResults")}
              body={filtered ? t("peopleEmptyFiltered") : t("peopleEmpty")}
              action={
                !filtered && can(me, "people.employee.create") ? (
                  <ButtonLink kind="primary" icon={UserPlus} to="/employees/new">
                    {t("newEmployee")}
                  </ButtonLink>
                ) : undefined
              }
            />
          ) : null}
        </TableWrap>
        {rows.length > 0 ? (
          <Pager page={page} pageSize={PAGE_SIZE} count={query.data?.count ?? 0} onPage={setPage} />
        ) : null}
      </SectionCard>
    </Page>
  );
}

// --- add employee: three steps -------------------------------------------------------------------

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
    "work_email",
    "work_phone",
    "employee_code",
    "job_title",
    "joined_on",
    "department_id",
    "branch_id",
    "manager_id",
    "dotted_line_manager_id",
  ],
};

type Outcome = {
  employee: Employee;
  account?: { id: string; email: string; password: string };
  accessError?: string;
  levelError?: string;
  hrError?: string;
  hrSaved?: boolean;
};

export function EmployeeCreate() {
  const [run, setRun] = useState(0);
  return <CreateFlow key={run} onAnother={() => setRun((n) => n + 1)} />;
}

function CreateFlow({ onAnother }: { onAnother: () => void }) {
  const { me } = useSession();
  const toast = useToast();
  const queryClient = useQueryClient();
  const mayGiveAccess = can(me, "accounts.user.create") && can(me, "accounts.user.assign_role");
  const roles = useRoles(mayGiveAccess);
  const lockedLevels = useSensitiveLevels(roles.data, isOwner(me));
  const hrFieldsOn = hrAllowed(me, "profiles", "hr.profile.update");
  const onboardingFields = useOnboardingFields(hrFieldsOn);
  const personalGroups = bySection(onboardingFields.data, "personal");
  const jobGroups = bySection(onboardingFields.data, "job");
  const moreGroups = bySection(onboardingFields.data, "more");
  const stepKeys = [
    "personal",
    "job",
    ...(moreGroups.length > 0 ? ["more"] : []),
    ...(mayGiveAccess ? ["access"] : []),
  ];
  const total = stepKeys.length;
  const [hrDraft, setHrDraft] = useState<HrDraft>({});
  const [hrProblem, setHrProblem] = useState<Record<string, string>>({});
  const [step, setStep] = useState(1);
  const [reached, setReached] = useState(1);
  const formRef = useRef<HTMLFormElement>(null);
  const currentStep = stepKeys[step - 1] ?? "personal";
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
  // The employee code is automatic unless the user chooses to type one.
  const [manualCode, setManualCode] = useState(false);
  const [department, setDepartment] = useState("");
  const [branch, setBranch] = useState("");
  // What the user picked; ``undefined`` means "not chosen yet", so the server's recommendation
  // applies and follows the placement. A choice (even "nobody") is never overwritten.
  const [managerChoice, setManagerChoice] = useState<PersonRef | null | undefined>(undefined);
  const [dottedChoice, setDottedChoice] = useState<PersonRef | null | undefined>(undefined);
  const suggestions = useManagerSuggestions(department, branch);
  const manager =
    managerChoice !== undefined ? managerChoice : recommendedPerson(suggestions.data, "line");
  const dotted =
    dottedChoice !== undefined ? dottedChoice : recommendedPerson(suggestions.data, "dotted_line");
  const [giveAccess, setGiveAccess] = useState(true);
  const [accessEmail, setAccessEmail] = useState<string | null>(null);
  const [roleId, setRoleId] = useState("");
  const [problem, setProblem] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const roleList = roles.data;
  const defaultRole = roleList?.find((r) => r.is_active && r.name.toLowerCase() === "employee");
  const chosenRole = roleId || defaultRole?.id || "";
  const email = accessEmail ?? (draft.work_email || draft.personal_email);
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
  const stepLabel: Record<string, string> = {
    personal: t("stepPersonal"),
    job: t("stepJob"),
    more: t("hrStepMore"),
    access: t("stepAccess"),
  };
  const labels = stepKeys.map((key) => stepLabel[key] ?? key);
  const hrFieldsOf = (key: string): HrFieldDef[] =>
    (key === "personal"
      ? personalGroups
      : key === "job"
        ? jobGroups
        : key === "more"
          ? moreGroups
          : []
    ).flatMap((g) => g.fields);
  const hrValues = (): Record<string, unknown> => {
    const found: Record<string, unknown> = {};
    for (const group of [...personalGroups, ...jobGroups, ...moreGroups])
      for (const field of group.fields) {
        const value = payloadValue(field, hrDraft[field.key]);
        if (value !== null) found[field.key] = value;
      }
    return found;
  };
  const setHrValue = (key: string, value: DraftValue) => {
    setHrDraft((d) => ({ ...d, [key]: value }));
    setHrProblem((p) => {
      const rest = { ...p };
      delete rest[`values.${key}`];
      return rest;
    });
  };
  const stepOfHrField = (key: string): number => {
    for (const [index, name] of stepKeys.entries())
      if (hrFieldsOf(name).some((f) => `values.${f.key}` === key || f.key === key))
        return index + 1;
    return 0;
  };
  const fieldMsg = (field: string) => problem[field] ?? fieldError(error, field);

  /** What is missing or malformed on one step: the server's rules for its fields. */
  function issuesFor(key: string): { issues: Issues; hr: Issues } {
    const hr: Issues = {};
    for (const field of hrFieldsOf(key))
      if (field.required && isBlank(payloadValue(field, hrDraft[field.key])))
        hr[`values.${field.key}`] = t("hrRequiredHere");
    let issues: Issues = {};
    if (key === "personal") issues = validatePersonal(draft);
    else if (key === "job") issues = validateJob(draft, { department, branch, manualCode });
    else if (key === "access")
      issues = validateAccess({ give: mayGiveAccess && giveAccess, email, roleId: chosenRole });
    return { issues, hr };
  }
  const stepValid = stepKeys.map((key) => {
    const { issues, hr } = issuesFor(key);
    return Object.keys(issues).length === 0 && Object.keys(hr).length === 0;
  });

  function showIssues(key: string, extra: Issues = {}) {
    const { issues, hr } = issuesFor(key);
    setProblem({ ...issues, ...extra });
    setHrProblem((p) => ({ ...p, ...hr }));
    return Object.keys(issues).length + Object.keys(hr).length + Object.keys(extra).length === 0;
  }

  function focusSoon() {
    window.setTimeout(() => {
      if (formRef.current) focusFirstError(formRef.current);
    }, 60);
  }

  function moveTo(target: number) {
    setStep(target);
    setReached((r) => Math.max(r, target));
  }

  /** The code of an employee typed by hand must not be in use (also among former employees). */
  async function codeTaken(): Promise<boolean> {
    const code = draft.employee_code.trim().toLowerCase();
    try {
      const found = await call(employeesList({ query: { q: code, status: "all", page_size: 10 } }));
      return found.results.some((e) => e.employee_code.toLowerCase() === code);
    } catch {
      return false; // the server still refuses a duplicate when the employee is saved
    }
  }

  /** Extra check on the job step: a code typed by hand must not be in use already. */
  async function jobExtras(): Promise<Issues> {
    const early = issuesFor("job");
    if (
      manualCode &&
      draft.employee_code.trim() &&
      !early.issues.employee_code &&
      (await codeTaken())
    )
      return { employee_code: t("codeInUse") };
    return {};
  }

  async function next() {
    const key = currentStep;
    const extra = key === "job" ? await jobExtras() : {};
    if (showIssues(key, extra)) {
      setError(null);
      moveTo(step + 1);
    } else if (Object.keys(extra).length > 0) {
      focusSoon();
    }
  }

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
    if (dest < target) {
      showIssues(stepKeys[dest - 1] ?? "personal");
      focusSoon();
    } else {
      setProblem({});
    }
  }

  async function submit() {
    // Every step must still be valid (a step may have been changed after it was passed).
    const bad = stepValid.findIndex((ok) => !ok);
    if (bad >= 0) {
      moveTo(bad + 1);
      showIssues(stepKeys[bad] ?? "personal");
      focusSoon();
      return;
    }
    const extra = await jobExtras();
    if (Object.keys(extra).length > 0) {
      moveTo(stepKeys.indexOf("job") + 1);
      showIssues("job", extra);
      focusSoon();
      return;
    }
    setProblem({});
    setBusy(true);
    setError(null);
    const hrToSave = hrValues();
    if (hrFieldsOn && (Object.keys(hrToSave).length > 0 || onboardingFields.data?.fields.length)) {
      // Dry run: the server checks every value (and the required ones) before anything is created.
      try {
        await call(hrValuesValidate({ body: { values: hrToSave, onboarding: true } }));
      } catch (caught) {
        if (caught instanceof ApiError && Object.keys(caught.fieldErrors()).length > 0) {
          const found = caught.fieldErrors();
          setHrProblem(found);
          const first = Object.keys(found).map(stepOfHrField).filter(Boolean).sort()[0];
          if (first) {
            moveTo(first);
            focusSoon();
          }
        } else {
          setError(caught);
        }
        setBusy(false);
        return;
      }
    }
    let employee: Employee;
    try {
      employee = await call(
        employeesCreate({
          body: {
            ...draft,
            personal_email: draft.personal_email.trim() || undefined,
            personal_phone: draft.personal_phone || undefined,
            // No code: the server assigns the next one of the sequence.
            employee_code: manualCode ? draft.employee_code.trim() || undefined : undefined,
            joined_on: draft.joined_on || null,
            department_id: department,
            branch_id: branch,
            manager_id: manager?.id ?? null,
            dotted_line_manager_id: dotted?.id ?? null,
          },
        }),
      );
    } catch (caught) {
      setError(caught);
      // Show the step that holds the field the server complained about.
      if (caught instanceof ApiError) {
        const fields = Object.keys(caught.fieldErrors());
        const hit = [1, 2].find((s) => fields.some((f) => STEP_FIELDS[s]?.includes(f)));
        if (hit) {
          moveTo(hit);
          focusSoon();
        }
      }
      setBusy(false);
      return;
    }
    const result: Outcome = { employee };
    if (hrFieldsOn && Object.keys(hrToSave).length > 0) {
      try {
        await call(
          hrEmployeeValuesUpdate({
            path: { employee_id: employee.id },
            body: { values: hrToSave, onboarding: true },
          }),
        );
        result.hrSaved = true;
      } catch (caught) {
        result.hrError = caught instanceof ApiError ? caught.text : t("error.UNKNOWN");
      }
    }
    if (mayGiveAccess && giveAccess) {
      try {
        const made = await call(
          usersCreate({
            body: {
              email: email.trim(),
              display_name: employee.full_name,
              employee_id: employee.id,
            },
          }),
        );
        result.account = {
          id: made.user.id,
          email: made.user.email,
          password: made.temporary_password,
        };
        try {
          await call(
            roleAssignmentsCreate({ body: { user_id: made.user.id, role_id: chosenRole } }),
          );
        } catch (caught) {
          result.levelError = caught instanceof ApiError ? caught.text : t("error.UNKNOWN");
        }
      } catch (caught) {
        result.accessError = caught instanceof ApiError ? caught.text : t("error.UNKNOWN");
      }
    }
    await queryClient.invalidateQueries({ queryKey: ["employees"] });
    await queryClient.invalidateQueries({ queryKey: ["workforce-summary"] });
    await queryClient.invalidateQueries({ queryKey: ["job-titles"] });
    await queryClient.invalidateQueries({ queryKey: ["users"] });
    await queryClient.invalidateQueries({ queryKey: ["employees-next-code"] });
    await queryClient.invalidateQueries({ queryKey: ["hr"] });
    toast(t("employeeCreated"));
    setOutcome(result);
    setBusy(false);
  }

  if (outcome) {
    const { employee, account } = outcome;
    return (
      <Page
        title={t("employeeAdded", { name: employee.full_name })}
        description={t("employeeAddedBody")}
      >
        <SectionCard>
          <ul className="result-list">
            <li className="result-ok">
              <CircleCheck size={18} aria-hidden="true" />
              {t("employeeCreated")}
            </li>
            {outcome.hrSaved ? (
              <li className="result-ok">
                <CircleCheck size={18} aria-hidden="true" />
                {t("hrValuesSaved")}
              </li>
            ) : null}
            {account ? (
              <li className="result-ok">
                <CircleCheck size={18} aria-hidden="true" />
                {t("accountCreatedFor", { email: account.email })}
              </li>
            ) : null}
          </ul>
          {outcome.hrError ? (
            <Notice>
              <strong>{t("hrValuesNotSaved")}.</strong>{" "}
              {t("hrValuesNotSavedBody", { reason: outcome.hrError })} {t("hrOpenProfileToFinish")}
            </Notice>
          ) : null}
          {outcome.accessError ? (
            <Notice>
              <strong>{t("accessNotCreated")}.</strong>{" "}
              {t("accessNotCreatedBody", { reason: outcome.accessError })}
            </Notice>
          ) : null}
          {outcome.levelError ? (
            <Notice>
              <strong>{t("accessLevelNotGiven")}.</strong>{" "}
              {t("accessLevelNotGivenBody", { reason: outcome.levelError })}
            </Notice>
          ) : null}
          {account ? (
            <OneTimePassword
              password={account.password}
              email={account.email}
              title={t("oneTimePassword")}
            />
          ) : null}
          <div className="form-actions form-actions-end">
            {outcome.accessError || outcome.levelError ? (
              <ButtonLink kind="secondary" to={`/employees/${employee.id}?tab=access`}>
                {t("tabAccess")}
              </ButtonLink>
            ) : (
              <Button onClick={onAnother}>{t("addAnother")}</Button>
            )}
            <ButtonLink kind="primary" to={`/employees/${employee.id}`}>
              {t("openProfile")}
            </ButtonLink>
          </div>
        </SectionCard>
      </Page>
    );
  }

  return (
    <Page
      title={t("newEmployee")}
      description={t("newEmployeeDescription")}
      back={{ to: "/employees", label: t("people") }}
    >
      <Stepper step={step} labels={labels} valid={stepValid} reached={reached} onSelect={goTo} />
      <form
        ref={formRef}
        noValidate
        className="form-sections"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (step < total) void next();
          else void submit();
        }}
      >
        <ErrorBanner error={error} />
        <p className="step-count muted">{t("stepOf", { step, total })}</p>
        {currentStep === "personal" ? (
          <>
            <SectionCard title={t("sectionPersonal")} description={t("personalContactHelp")}>
              <div className="form-grid">
                <TextField
                  label={t("firstName")}
                  required
                  value={draft.first_name}
                  onChange={(e) => set("first_name", e.target.value)}
                  error={fieldMsg("first_name")}
                />
                <TextField
                  label={t("lastName")}
                  value={draft.last_name}
                  onChange={(e) => set("last_name", e.target.value)}
                  error={fieldMsg("last_name")}
                />
                <TextField
                  label={t("personalEmail")}
                  type="email"
                  autoComplete="off"
                  value={draft.personal_email}
                  onChange={(e) => set("personal_email", e.target.value)}
                  error={fieldMsg("personal_email")}
                />
                <PhoneField
                  label={t("personalPhone")}
                  value={draft.personal_phone}
                  onChange={(value) => set("personal_phone", value)}
                  error={fieldMsg("personal_phone")}
                />
              </div>
            </SectionCard>
            <HrFieldsBlock
              groups={personalGroups}
              draft={hrDraft}
              onChange={setHrValue}
              errors={hrProblem}
            />
          </>
        ) : null}
        {currentStep === "job" ? (
          <>
            <SectionCard title={t("sectionWork")} description={t("workContactHint")}>
              <div className="form-grid">
                <TextField
                  label={t("workEmail")}
                  type="email"
                  value={draft.work_email}
                  onChange={(e) => set("work_email", e.target.value)}
                  error={fieldMsg("work_email")}
                />
                <PhoneField
                  label={t("workPhone")}
                  value={draft.work_phone}
                  onChange={(value) => set("work_phone", value)}
                  error={fieldMsg("work_phone")}
                />
                <EmployeeCodeField
                  value={draft.employee_code}
                  manual={manualCode}
                  onChange={(value) => set("employee_code", value)}
                  onManualChange={setManualCode}
                  error={fieldMsg("employee_code")}
                />
                <JobTitleField
                  value={draft.job_title}
                  onChange={(value) => set("job_title", value)}
                  error={fieldMsg("job_title")}
                />
                <TextField
                  label={t("joinedOn")}
                  type="date"
                  value={draft.joined_on}
                  onChange={(e) => set("joined_on", e.target.value)}
                  error={fieldMsg("joined_on")}
                />
              </div>
            </SectionCard>
            <SectionCard title={t("sectionPlacement")}>
              <div className="form-grid">
                <BranchSelect
                  label={t("branch")}
                  required
                  value={branch}
                  onChange={(value) => {
                    setBranch(value);
                    clearProblem("branch_id");
                  }}
                  error={fieldMsg("branch_id")}
                />
                <DepartmentSelect
                  label={t("department")}
                  required
                  value={department}
                  onChange={(value) => {
                    setDepartment(value);
                    clearProblem("department_id");
                  }}
                  error={fieldMsg("department_id")}
                />
                <ManagerPicker
                  label={t("reportsTo")}
                  value={manager}
                  onChange={setManagerChoice}
                  departmentId={department}
                  branchId={branch}
                  note={
                    managerChoice === undefined && manager ? t("suggestedFromHierarchy") : undefined
                  }
                  error={fieldMsg("manager_id")}
                />
                <ManagerPicker
                  label={t("dottedLineManager")}
                  kind="dotted_line"
                  value={dotted}
                  onChange={setDottedChoice}
                  departmentId={department}
                  branchId={branch}
                  hint={t("dottedLineHint")}
                  note={
                    dottedChoice === undefined && dotted ? t("suggestedFromHierarchy") : undefined
                  }
                  error={fieldMsg("dotted_line_manager_id")}
                />
              </div>
            </SectionCard>
            <HrFieldsBlock
              groups={jobGroups}
              draft={hrDraft}
              onChange={setHrValue}
              errors={hrProblem}
            />
          </>
        ) : null}
        {currentStep === "more" ? (
          <>
            <p className="muted">{t("hrMoreDetailsDescription")}</p>
            <HrFieldsBlock
              groups={moreGroups}
              draft={hrDraft}
              onChange={setHrValue}
              errors={hrProblem}
            />
          </>
        ) : null}
        {currentStep === "access" ? (
          <SectionCard title={t("stepAccess")}>
            <div className="form-stack">
              <Checkbox
                label={t("giveAccessNow")}
                checked={giveAccess}
                onChange={(e) => setGiveAccess(e.target.checked)}
              />
              <p className="muted">{t("giveAccessNowHelp")}</p>
              {giveAccess ? (
                <div className="form-grid">
                  <TextField
                    label={t("accountEmail")}
                    type="email"
                    required
                    value={email}
                    hint={t("accessEmailHint")}
                    onChange={(e) => {
                      setAccessEmail(e.target.value);
                      clearProblem("access_email");
                    }}
                    error={problem.access_email ?? fieldError(error, "email")}
                  />
                  <Combobox
                    label={t("accessLevelPick")}
                    value={chosenRole}
                    required
                    onChange={(value) => {
                      setRoleId(value);
                      clearProblem("access_role");
                    }}
                    options={roleOptions(roleList, isOwner(me), lockedLevels)}
                    placeholder={t("choose")}
                    hint={t("accessLevelPickHelp")}
                    error={problem.access_role}
                  />
                </div>
              ) : null}
            </div>
          </SectionCard>
        ) : null}
        <div className="form-actions form-actions-end">
          {step > 1 ? (
            <Button
              onClick={() => {
                setProblem({});
                setStep(step - 1);
              }}
            >
              {t("back")}
            </Button>
          ) : (
            <ButtonLink to="/employees">{t("cancel")}</ButtonLink>
          )}
          {step < total ? (
            <Button kind="primary" type="submit">
              {t("continue")}
            </Button>
          ) : (
            <Button kind="primary" type="submit" icon={UserPlus} busy={busy}>
              {t("addEmployeeFinish")}
            </Button>
          )}
        </div>
      </form>
    </Page>
  );
}

// --- profile -------------------------------------------------------------------------------------

type SectionKey = "personal" | "contact" | "private" | "job" | "manager" | "placement";

function ProfileSection({
  title,
  canEdit,
  editing,
  editLabel,
  onEdit,
  onCancel,
  onSave,
  saving,
  error,
  view,
  form,
}: {
  title: string;
  canEdit: boolean;
  editing: boolean;
  editLabel?: string;
  onEdit: () => void;
  onCancel: () => void;
  onSave: () => void;
  saving: boolean;
  error?: ReactNode;
  view: ReactNode;
  form: ReactNode;
}) {
  return (
    <SectionCard
      title={title}
      actions={
        canEdit && !editing ? (
          <Button kind="ghost" icon={Pencil} onClick={onEdit}>
            {editLabel ?? t("edit")}
            <span className="sr-only"> {title}</span>
          </Button>
        ) : undefined
      }
    >
      {editing ? (
        <form
          noValidate
          className="form-stack"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            onSave();
          }}
        >
          {error}
          {form}
          <div className="form-actions form-actions-end">
            <Button onClick={onCancel}>{t("cancel")}</Button>
            <Button kind="primary" type="submit" busy={saving}>
              {t("save")}
            </Button>
          </div>
        </form>
      ) : (
        view
      )}
    </SectionCard>
  );
}

function DirectReports({ id }: { id: string }) {
  const reports = useQuery({
    queryKey: ["employees", { manager: id }],
    queryFn: () => call(employeesList({ query: { manager: id, page_size: 50 } })),
    retry: false,
  });
  const rows = reports.data?.results ?? [];
  if (reports.isPending || reports.isError) return null;
  return (
    <SectionCard title={`${t("directReports")} (${reports.data?.count ?? 0})`}>
      {rows.length === 0 ? (
        <p className="muted">{t("noDirectReports")}</p>
      ) : (
        <ul className="list">
          {rows.map((r) => (
            <li key={r.id}>
              <PersonCell
                name={r.full_name}
                seed={r.id}
                secondary={r.job_title}
                link={<Link to={`/employees/${r.id}`}>{r.full_name}</Link>}
              />
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

export function EmployeeDetail() {
  const { id = "" } = useParams();
  const { me } = useSession();
  const toast = useToast();
  const queryClient = useQueryClient();
  const reference = useReferenceData();
  const countries = callingCountries(reference.data);
  const [params, setParams] = useSearchParams();
  // The computed completion of this profile (HR's view, or your own) and what HR asked of you.
  // Called before the early returns below, so it works from the route's id.
  const ownProfile = me?.employee?.id === id;
  const hrView = hrAllowed(me, "profiles") && canFor(me, "hr.profile.view", id);
  const completionProfile = useHrProfile(
    hrView ? id : "me",
    hrAllowed(me, "profiles") && (hrView || ownProfile),
  );
  // Notes about this person: HR with the right or somebody above them; never the person.
  const noteRights = useNoteRights(id, hrAllowed(me, "profiles") && !ownProfile);
  const myRequests = useMyRequests(ownProfile && hrAllowed(me, "profiles"));
  const query = useQuery({
    queryKey: ["employee", id],
    queryFn: () => call(employeesGet({ path: { employee_id: id } })),
    retry: false,
  });
  const [editing, setEditing] = useState<SectionKey | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [manager, setManager] = useState<PersonRef | null>(null);
  const [dottedManager, setDottedManager] = useState<PersonRef | null>(null);
  const [place, setPlace] = useState({ department: "", branch: "" });
  const [placeManager, setPlaceManager] = useState<PersonRef | null>(null);
  const [replacement, setReplacement] = useState<PersonRef | null>(null);
  const [askReplacement, setAskReplacement] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const done = async (data: Employee) => {
    queryClient.setQueryData(["employee", id], data);
    await queryClient.invalidateQueries({ queryKey: ["employees"] });
    await queryClient.invalidateQueries({ queryKey: ["workforce-summary"] });
    await queryClient.invalidateQueries({ queryKey: ["job-titles"] });
  };
  const update = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      call(employeesUpdate({ path: { employee_id: id }, body })),
    onSuccess: async (data) => {
      setEditing(null);
      await done(data);
      toast(t("employeeSaved"));
    },
  });
  // A transfer changes the department and branch; the manager (chosen from people near the new
  // placement) is saved with it. Each part is sent only when it changed.
  const move = useMutation({
    mutationFn: async (v: {
      department_id?: string;
      branch_id?: string;
      manager?: { id: string | null };
    }) => {
      let data: Employee | null = null;
      try {
        if (v.department_id || v.branch_id)
          data = await call(
            employeesTransfer({
              path: { employee_id: id },
              body: { department_id: v.department_id, branch_id: v.branch_id },
            }),
          );
        if (v.manager)
          data = await call(
            employeesUpdate({ path: { employee_id: id }, body: { manager_id: v.manager.id } }),
          );
      } catch (caught) {
        // The transfer may have gone through before the manager failed: show the saved state.
        await queryClient.invalidateQueries({ queryKey: ["employee", id] });
        throw caught;
      }
      return data as Employee;
    },
    onSuccess: async (data) => {
      setEditing(null);
      await done(data);
      toast(t("employeeTransferred"));
    },
  });
  const status = useMutation({
    mutationFn: (active: boolean) =>
      call(
        active
          ? employeesReactivate({ path: { employee_id: id } })
          : employeesDeactivate({
              path: { employee_id: id },
              body: { replacement_manager_id: replacement?.id ?? null },
            }),
      ),
    onSuccess: async (data) => {
      setAskReplacement(false);
      setConfirming(false);
      setReplacement(null);
      await done(data);
      toast(data.status === "active" ? t("employeeReactivated") : t("employeeDeactivated"));
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === "DEPENDENCY_VIOLATION")
        setAskReplacement(true);
    },
  });

  if (query.isPending) return <Loading />;
  if (query.error instanceof ApiError && query.error.status === 404) return <NotFound />;
  if (!query.data) return <ErrorBanner error={query.error} />;
  const e = query.data;
  const active = e.status === "active";
  // The server says what the caller may do with this person (same scope test as the write).
  const canEdit = active && e.can_update === true;
  const canTransfer = active && e.can_transfer === true;
  const canStatus = e.can_deactivate === true;
  const hasPersonal = e.personal_email !== undefined || e.personal_phone !== undefined;
  const showAccess = can(me, "accounts.user.view");
  const isSelf = me?.employee?.id === e.id;
  const hrProfiles = hrAllowed(me, "profiles") && canFor(me, "hr.profile.view", e.id);
  const hrCanUpdate = canFor(me, "hr.profile.update", e.id);
  const isOwn = me?.employee?.id === e.id;
  // Your own profile is edited through the self-service route unless you may edit it as HR.
  const hrWho = isOwn && !hrCanUpdate ? "me" : e.id;
  const tab = params.get("tab") ?? "personal";
  const begin = (key: SectionKey, values: Record<string, string>) => {
    update.reset();
    move.reset();
    setDraft(values);
    setEditing(key);
  };
  const field = (key: string, label: string, type = "text") => (
    <TextField
      key={key}
      label={label}
      type={type}
      value={draft[key] ?? ""}
      onChange={(ev) => setDraft({ ...draft, [key]: ev.target.value })}
      error={fieldError(update.error, key)}
    />
  );
  const saveFields = (keys: string[]) => {
    const body: Record<string, unknown> = {};
    for (const key of keys)
      body[key] = key === "joined_on" ? draft[key] || null : (draft[key] ?? "");
    update.mutate(body);
  };
  const startPlacement = () => {
    move.reset();
    setPlace({ department: e.department?.id ?? "", branch: e.branch?.id ?? "" });
    setPlaceManager(e.manager);
    setEditing("placement");
  };
  const banner = <ErrorBanner error={update.error ?? move.error} />;
  const stop = () => {
    setEditing(null);
    update.reset();
    move.reset();
  };

  const completionData = completionProfile.data;
  const personal = (
    <div className="tab-stack">
      {completionData?.completion && hrProfiles ? (
        <CompletionCard
          employeeId={e.id}
          name={e.full_name}
          profile={completionData}
          canRequest={active && canFor(me, "hr.profile.update", e.id)}
          documentsOn={hrOn(me, "documents")}
        />
      ) : completionData?.completion && isSelf && completionData.completion.total > 0 ? (
        <SectionCard title={t("hrReqCompletionTitle")}>
          <CompletionSummary completion={completionData.completion} />
        </SectionCard>
      ) : null}
      <ProfileSection
        title={t("personalDetails")}
        canEdit={canEdit}
        editing={editing === "personal"}
        onEdit={() => begin("personal", { first_name: e.first_name, last_name: e.last_name })}
        onCancel={stop}
        onSave={() => saveFields(["first_name", "last_name"])}
        saving={update.isPending}
        error={banner}
        view={
          <DetailList
            rows={[
              { label: t("firstName"), value: e.first_name },
              { label: t("lastName"), value: e.last_name },
            ]}
          />
        }
        form={
          <div className="form-grid">
            {field("first_name", t("firstName"))}
            {field("last_name", t("lastName"))}
          </div>
        }
      />
      <ProfileSection
        title={t("contactDetails")}
        canEdit={canEdit}
        editing={editing === "contact"}
        onEdit={() => begin("contact", { work_email: e.work_email, work_phone: e.work_phone })}
        onCancel={stop}
        onSave={() => saveFields(["work_email", "work_phone"])}
        saving={update.isPending}
        error={banner}
        view={
          <DetailList
            rows={[
              {
                label: t("workEmail"),
                value: e.work_email ? <a href={`mailto:${e.work_email}`}>{e.work_email}</a> : null,
              },
              {
                label: t("workPhone"),
                value: e.work_phone ? (
                  <a href={`tel:${e.work_phone}`}>{formatPhone(e.work_phone, countries)}</a>
                ) : null,
              },
            ]}
          />
        }
        form={
          <div className="form-grid">
            {field("work_email", t("workEmail"), "email")}
            <PhoneField
              label={t("workPhone")}
              value={draft.work_phone ?? ""}
              onChange={(value) => setDraft((d) => ({ ...d, work_phone: value }))}
              error={fieldError(update.error, "work_phone")}
            />
          </div>
        }
      />
      {isOwn && !canEdit ? <OwnContactCard /> : null}
      {hasPersonal && !(isOwn && !canEdit) ? (
        <ProfileSection
          title={t("personalContact")}
          canEdit={canEdit}
          editing={editing === "private"}
          onEdit={() =>
            begin("private", {
              personal_email: e.personal_email ?? "",
              personal_phone: e.personal_phone ?? "",
            })
          }
          onCancel={stop}
          onSave={() => saveFields(["personal_email", "personal_phone"])}
          saving={update.isPending}
          error={banner}
          view={
            <DetailList
              rows={[
                {
                  label: t("personalEmail"),
                  value: e.personal_email ? (
                    <a href={`mailto:${e.personal_email}`}>{e.personal_email}</a>
                  ) : null,
                },
                {
                  label: t("personalPhone"),
                  value: e.personal_phone ? (
                    <a href={`tel:${e.personal_phone}`}>
                      {formatPhone(e.personal_phone, countries)}
                    </a>
                  ) : null,
                },
              ]}
            />
          }
          form={
            <div className="form-grid">
              {field("personal_email", t("personalEmail"), "email")}
              <PhoneField
                label={t("personalPhone")}
                value={draft.personal_phone ?? ""}
                onChange={(value) => setDraft((d) => ({ ...d, personal_phone: value }))}
                error={fieldError(update.error, "personal_phone")}
              />
            </div>
          }
        />
      ) : null}
      <HrProfileSections
        who={hrWho}
        place="personal"
        enabled={hrProfiles || isOwn}
        canEdit={active && (hrCanUpdate || isOwn)}
      />
    </div>
  );

  const job = (
    <div className="tab-stack">
      <ProfileSection
        title={t("jobDetails")}
        canEdit={canEdit}
        editing={editing === "job"}
        onEdit={() =>
          begin("job", {
            employee_code: e.employee_code,
            job_title: e.job_title,
            joined_on: e.joined_on ?? "",
          })
        }
        onCancel={stop}
        onSave={() => saveFields(["employee_code", "job_title", "joined_on"])}
        saving={update.isPending}
        error={banner}
        view={
          <DetailList
            rows={[
              { label: t("employeeCode"), value: e.employee_code },
              { label: t("jobTitle"), value: e.job_title },
              { label: t("joinedOn"), value: e.joined_on ? formatDate(e.joined_on) : null },
              ...(e.left_on ? [{ label: t("leftOn"), value: formatDate(e.left_on) }] : []),
            ]}
          />
        }
        form={
          <div className="form-grid">
            {field("employee_code", t("employeeCode"))}
            <JobTitleField
              value={draft.job_title ?? ""}
              onChange={(value) => setDraft({ ...draft, job_title: value })}
              error={fieldError(update.error, "job_title")}
            />
            {field("joined_on", t("joinedOn"), "date")}
          </div>
        }
      />
      <ProfileSection
        title={t("placement")}
        canEdit={canTransfer}
        editLabel={t("transfer")}
        editing={editing === "placement"}
        onEdit={() => {
          startPlacement();
        }}
        onCancel={stop}
        onSave={() => {
          const department_id =
            place.department !== e.department?.id ? place.department : undefined;
          const branch_id = place.branch !== e.branch?.id ? place.branch : undefined;
          const managerChanged = (placeManager?.id ?? null) !== (e.manager?.id ?? null);
          if (!department_id && !branch_id && !managerChanged) stop();
          else
            move.mutate({
              department_id,
              branch_id,
              manager: managerChanged ? { id: placeManager?.id ?? null } : undefined,
            });
        }}
        saving={move.isPending}
        error={banner}
        view={
          <DetailList
            rows={[
              {
                label: t("branch"),
                value: e.branch ? (
                  <Link to={`/branches/${e.branch.id}`}>{e.branch.name}</Link>
                ) : null,
                icon: MapPin,
              },
              {
                label: t("department"),
                value: e.department ? (
                  <Link to={`/departments/${e.department.id}`}>{e.department.name}</Link>
                ) : null,
                icon: Network,
              },
            ]}
          />
        }
        form={
          <>
            <p className="muted">{t("transferHelp")}</p>
            <div className="form-grid">
              <BranchSelect
                label={t("branch")}
                value={place.branch}
                onChange={(value) => setPlace({ ...place, branch: value })}
              />
              <DepartmentSelect
                label={t("department")}
                value={place.department}
                onChange={(value) => setPlace({ ...place, department: value })}
              />
              <ManagerPicker
                label={t("reportsTo")}
                value={placeManager}
                onChange={setPlaceManager}
                departmentId={place.department}
                branchId={place.branch}
                exclude={e.id}
                error={fieldError(move.error, "manager_id")}
              />
            </div>
          </>
        }
      />
      <ProfileSection
        title={t("reportingLine")}
        canEdit={canEdit}
        editing={editing === "manager"}
        onEdit={() => {
          update.reset();
          setManager(e.manager);
          setDottedManager(e.dotted_line_manager);
          setEditing("manager");
        }}
        onCancel={stop}
        onSave={() =>
          update.mutate({
            manager_id: manager?.id ?? null,
            dotted_line_manager_id: dottedManager?.id ?? null,
          })
        }
        saving={update.isPending}
        error={banner}
        view={
          <>
            <div className="subsection">
              <h3 className="subsection-title">
                <UserRoundCheck size={16} aria-hidden="true" />
                {t("reportsTo")}
              </h3>
              {e.manager ? (
                <PersonCell
                  name={e.manager.full_name}
                  seed={e.manager.id}
                  secondary={e.manager.employee_code}
                  link={<Link to={`/employees/${e.manager.id}`}>{e.manager.full_name}</Link>}
                />
              ) : (
                <p className="muted">{t("noManager")}</p>
              )}
            </div>
            <div className="subsection">
              <h3 className="subsection-title">
                <Network size={16} aria-hidden="true" />
                {t("dottedLineManagerShort")}
              </h3>
              {e.dotted_line_manager ? (
                <PersonCell
                  name={e.dotted_line_manager.full_name}
                  seed={e.dotted_line_manager.id}
                  secondary={e.dotted_line_manager.employee_code}
                  link={
                    <Link to={`/employees/${e.dotted_line_manager.id}`}>
                      {e.dotted_line_manager.full_name}
                    </Link>
                  }
                />
              ) : (
                <p className="muted">{t("noDottedLine")}</p>
              )}
            </div>
          </>
        }
        form={
          <div className="form-grid">
            <ManagerPicker
              label={t("reportsTo")}
              value={manager}
              onChange={setManager}
              departmentId={e.department?.id ?? ""}
              branchId={e.branch?.id ?? ""}
              exclude={e.id}
              error={fieldError(update.error, "manager_id")}
            />
            <ManagerPicker
              label={t("dottedLineManager")}
              kind="dotted_line"
              value={dottedManager}
              onChange={setDottedManager}
              departmentId={e.department?.id ?? ""}
              branchId={e.branch?.id ?? ""}
              exclude={e.id}
              hint={t("dottedLineHint")}
              error={fieldError(update.error, "dotted_line_manager_id")}
            />
          </div>
        }
      />
      <HrProfileSections
        who={hrWho}
        place="job"
        enabled={hrProfiles || isOwn}
        canEdit={active && (hrCanUpdate || isOwn)}
      />
      <DirectReports id={e.id} />
    </div>
  );

  const showLeave =
    moduleOn(me, "leave") &&
    featureOn(me, "leave", "balances") &&
    canFor(me, "leave.balance.view", e.id);
  const tabs = [
    { key: "personal", label: t("tabPersonal"), panel: personal },
    { key: "job", label: t("tabJob"), panel: job },
    ...(showLeave
      ? [{ key: "leave", label: t("tabLeave"), panel: <LeaveTab employee={e} /> }]
      : []),
    ...(attendanceOn(me, "checkin") && canFor(me, "attendance.record.view", e.id)
      ? [
          {
            key: "attendance",
            label: t("tabAttendance"),
            panel: <AttendanceTab employee={e} active={tab === "attendance"} />,
          },
        ]
      : []),
    // The same rule on Android: the salary (salary.view) or the payslips (payslip.view) of the person.
    ...((payrollOn(me, "structures") && canFor(me, "payroll.salary.view", e.id)) ||
    (payrollOn(me, "payslips") && canFor(me, "payroll.payslip.view", e.id))
      ? [
          {
            key: "pay",
            label: t("tabPay"),
            panel: <PayTab employee={e} active={tab === "pay"} />,
          },
        ]
      : []),
    // Your own documents and history are always yours to see (the server's "me" routes), also
    // without an HR view right; HR sees them through its rights.
    ...(hrAllowed(me, "documents") && (canFor(me, "hr.document.view", e.id) || isSelf)
      ? [
          {
            key: "documents",
            label: t("hrTabDocuments"),
            panel: (
              <div className="tab-stack">
                <MissingDocuments completion={completionData?.completion} />
                {canFor(me, "hr.document.view", e.id) ? (
                  <DocumentsPanel
                    who={e.id}
                    canManage={canFor(me, "hr.document.manage", e.id) && active}
                  />
                ) : (
                  <DocumentsPanel who="me" canManage={false} />
                )}
              </div>
            ),
          },
        ]
      : []),
    // Equipment: HR with the right for this person; your own list is read only.
    ...(hrAllowed(me, "profiles") && (canFor(me, "hr.equipment.view", e.id) || isSelf)
      ? [
          {
            key: "equipment",
            label: t("hrTabEquipment"),
            panel: canFor(me, "hr.equipment.view", e.id) ? (
              <EquipmentPanel
                who={e.id}
                canManage={canFor(me, "hr.equipment.manage", e.id)}
                canAdd={canFor(me, "hr.equipment.manage", e.id) && active}
              />
            ) : (
              <EquipmentPanel who="me" canManage={false} />
            ),
          },
        ]
      : []),
    ...(noteRights.data?.can_read
      ? [
          {
            key: "notes",
            label: t("hrTabNotes"),
            panel: (
              <NotesPanel
                employeeId={e.id}
                personName={e.full_name}
                canAdd={noteRights.data.can_add}
              />
            ),
          },
        ]
      : []),
    ...(hrAllowed(me, "history") && (canFor(me, "hr.history.view", e.id) || isSelf)
      ? [
          {
            key: "history",
            label: t("hrTabHistory"),
            panel: canFor(me, "hr.history.view", e.id) ? (
              <HistoryPanel who={e.id} canManage={canFor(me, "hr.history.manage", e.id)} />
            ) : (
              <HistoryPanel who="me" canManage={false} />
            ),
          },
        ]
      : []),
    ...(hrAllowed(me, "onboarding") && canFor(me, "hr.onboarding.view", e.id)
      ? [
          {
            key: "onboarding",
            label: t("hrTabOnboarding"),
            panel: <OnboardingPanel employeeId={e.id} active={active} />,
          },
        ]
      : []),
    ...(exitOn(me) && canFor(me, "hr.exit.manage", e.id)
      ? [
          {
            key: "exit",
            label: t("exitTab"),
            panel: <ExitPanel employeeId={e.id} active={active} />,
          },
        ]
      : []),
    // What HR asked you to fill in or upload (your own profile only).
    ...(isSelf && hrAllowed(me, "profiles")
      ? [
          {
            key: "requests",
            label:
              openItemCount(myRequests.data) > 0
                ? t("hrReqTabCount", { count: openItemCount(myRequests.data) })
                : t("hrReqTab"),
            panel: <RequestsTab />,
          },
        ]
      : []),
    // Your own profile also lists the onboarding tasks given to you for other people.
    ...(isSelf && hrAllowed(me, "onboarding")
      ? [{ key: "mytasks", label: t("hrTabMyTasks"), panel: <MyTasksPanel /> }]
      : []),
    ...(showAccess
      ? [{ key: "access", label: t("tabAccess"), panel: <AccessTab employee={e} /> }]
      : []),
  ];

  return (
    <section className="page" aria-labelledby="page-title">
      <div className="profile-card card">
        <div className="profile-header">
          <Avatar name={e.full_name} seed={e.id} size={80} />
          <div className="profile-heading">
            <h1 id="page-title" className="profile-name">
              {e.full_name}
            </h1>
            <p className="profile-sub">{e.job_title || t("noJobTitle")}</p>
            <div className="chip-row">
              {e.department ? (
                <Link className="chip chip-quiet chip-link" to={`/departments/${e.department.id}`}>
                  <Network size={14} aria-hidden="true" />
                  {e.department.name}
                </Link>
              ) : null}
              {e.branch ? (
                <Link className="chip chip-quiet chip-link" to={`/branches/${e.branch.id}`}>
                  <MapPin size={14} aria-hidden="true" />
                  {e.branch.name}
                </Link>
              ) : null}
              {e.manager ? (
                <Link className="chip chip-quiet chip-link" to={`/employees/${e.manager.id}`}>
                  <UserRoundCheck size={14} aria-hidden="true" />
                  {t("reportsTo")} {e.manager.full_name}
                </Link>
              ) : null}
              {e.dotted_line_manager ? (
                <Link
                  className="chip chip-quiet chip-link"
                  to={`/employees/${e.dotted_line_manager.id}`}
                >
                  <Network size={14} aria-hidden="true" />
                  {t("dottedLineTo", { name: e.dotted_line_manager.full_name })}
                </Link>
              ) : null}
              <ActivePill active={active} />
              <HrCompletenessChip who={e.id} enabled={hrProfiles} />
            </div>
            <p className="profile-contact" data-testid="profile-contact">
              <span>{t("hmProfileCode", { code: e.employee_code })}</span>
              {e.work_email ? (
                <span>
                  <a href={`mailto:${e.work_email}`}>{e.work_email}</a>
                </span>
              ) : null}
              {e.work_phone ? (
                <span>
                  <a href={`tel:${e.work_phone.replace(/\s+/g, "")}`}>{e.work_phone}</a>
                </span>
              ) : null}
            </p>
          </div>
          {canTransfer || canStatus ? (
            <div className="page-actions">
              {canTransfer ? (
                <Button
                  icon={ArrowLeftRight}
                  onClick={() => {
                    setParams({ tab: "job" }, { replace: true });
                    startPlacement();
                  }}
                >
                  {t("transfer")}
                </Button>
              ) : null}
              {canStatus ? (
                <Menu label={t("moreActions")} trigger={<Ellipsis size={18} aria-hidden="true" />}>
                  {active ? (
                    <MenuItem icon={UserX} danger onSelect={() => setConfirming(true)}>
                      {t("deactivate")}
                    </MenuItem>
                  ) : (
                    <MenuItem icon={UserCheck} onSelect={() => status.mutate(true)}>
                      {t("reactivate")}
                    </MenuItem>
                  )}
                </Menu>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
      <ErrorBanner error={askReplacement ? null : status.error} />
      {isSelf && hrAllowed(me, "profiles") ? (
        <RequestsBanner profile={completionData} tabHref={`/employees/${e.id}?tab=requests`} />
      ) : null}
      <Tabs
        label={t("profileTabs")}
        tabs={tabs}
        active={tab}
        onChange={(key) => {
          stop();
          setParams(key === "personal" ? {} : { tab: key }, { replace: true });
        }}
      />
      <ConfirmDialog
        open={confirming}
        danger
        title={t("deactivateEmployeeTitle", { name: e.full_name })}
        body={askReplacement ? t("replacementManagerBody") : t("deactivateEmployeeBody")}
        confirmLabel={t("deactivate")}
        busy={status.isPending}
        error={<ErrorBanner error={askReplacement ? null : status.error} />}
        onCancel={() => {
          setConfirming(false);
          setAskReplacement(false);
          setReplacement(null);
        }}
        onConfirm={() => {
          if (askReplacement && !replacement) return;
          status.mutate(false);
        }}
      >
        {askReplacement ? (
          <EmployeePicker
            label={t("replacementManager")}
            value={replacement}
            onChange={setReplacement}
            exclude={e.id}
          />
        ) : null}
      </ConfirmDialog>
    </section>
  );
}
