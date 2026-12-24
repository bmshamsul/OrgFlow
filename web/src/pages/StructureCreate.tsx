/** Add department (three steps) and add branch (two steps): same stepper and layout as add employee. */
import {
  branchesCreate,
  departmentsCreate,
  employeesList,
  type Branch,
  type Department,
} from "@orgflow/api-client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, MapPin, Network } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";

import { ApiError, call } from "../api";
import { Combobox } from "../components/Combobox";
import { DepartmentSelect } from "../components/OrgChoice";
import { EmployeePicker, type PersonRef, type SuggestionGroup } from "../components/EmployeePicker";
import { PhoneField } from "../components/PhoneField";
import { Stepper } from "../components/Stepper";
import { focusFirstError } from "../components/formFocus";
import {
  reachableStep,
  validateBranchBasics,
  validateBranchLocation,
  validateDepartmentBasics,
  validateDepartmentPlacement,
  type Issues,
} from "../stepValidation";
import { useToast } from "../components/Toast";
import {
  Button,
  ButtonLink,
  DetailList,
  ErrorBanner,
  Page,
  SectionCard,
  TextField,
  fieldError,
} from "../components/ui";
import { countryOptions, departmentComboOptions, useDepartments, useReferenceData } from "../data";
import { canEverywhere, can, moduleOn } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";

const TOP = "__top__";

/** The step that holds a field, so a server error on it brings the user back there. */
function stepOfField(fields: Record<string, number>, error: unknown): number | null {
  if (!(error instanceof ApiError)) return null;
  const steps = Object.keys(error.fieldErrors())
    .map((f) => fields[f])
    .filter((s): s is number => s !== undefined);
  return steps.length ? Math.min(...steps) : null;
}

/** Shared step handling: which steps are valid, jumping forward only up to the first invalid
 * one, and moving focus to the first problem (the form's submit already does that for Next). */
function useSteps(
  total: number,
  issuesOf: (step: number) => Issues,
  setProblem: (issues: Issues) => void,
) {
  const [step, setStep] = useState(1);
  const [reached, setReached] = useState(1);
  const valid = Array.from({ length: total }, (_, i) => Object.keys(issuesOf(i + 1)).length === 0);
  const focusSoon = () =>
    window.setTimeout(() => {
      const form = document.querySelector("form.form-sections");
      if (form) focusFirstError(form);
    }, 60);
  const moveTo = (target: number) => {
    setStep(target);
    setReached((r) => Math.max(r, target));
  };
  /** Continue: stays on the step and shows its problems, or moves on. */
  const next = (): boolean => {
    const issues = issuesOf(step);
    setProblem(issues);
    if (Object.keys(issues).length > 0) return false;
    moveTo(step + 1);
    return true;
  };
  const goTo = (target: number) => {
    if (target === step) return;
    if (target < step) {
      setProblem({});
      setStep(target);
      return;
    }
    const dest = reachableStep(target, valid);
    moveTo(dest);
    if (dest < target) {
      setProblem(issuesOf(dest));
      focusSoon();
    } else {
      setProblem({});
    }
  };
  /** Before the final save: the first step that is no longer valid, shown with its problems. */
  const firstBad = (): boolean => {
    const bad = valid.findIndex((ok) => !ok);
    if (bad < 0) return false;
    moveTo(bad + 1);
    setProblem(issuesOf(bad + 1));
    focusSoon();
    return true;
  };
  return { step, setStep, reached, valid, next, goTo, firstBad, focusSoon, moveTo };
}

function Navigation({
  step,
  total,
  cancelTo,
  onBack,
  finish,
  busy,
}: {
  step: number;
  total: number;
  cancelTo: string;
  onBack: () => void;
  finish: string;
  busy: boolean;
}) {
  return (
    <div className="form-actions form-actions-end">
      {step > 1 ? (
        <Button onClick={onBack}>{t("back")}</Button>
      ) : (
        <ButtonLink to={cancelTo}>{t("cancel")}</ButtonLink>
      )}
      {step < total ? (
        <Button kind="primary" type="submit">
          {t("continue")}
        </Button>
      ) : (
        <Button kind="primary" type="submit" busy={busy}>
          {finish}
        </Button>
      )}
    </div>
  );
}

// --- department -----------------------------------------------------------------------------------

const DEPARTMENT_STEP: Record<string, number> = {
  name: 1,
  code: 1,
  description: 1,
  parent_id: 2,
  head_id: 3,
};

export function DepartmentCreate() {
  const [run, setRun] = useState(0);
  return <DepartmentFlow key={run} onAnother={() => setRun((n) => n + 1)} />;
}

function DepartmentFlow({ onAnother }: { onAnother: () => void }) {
  const { me } = useSession();
  const toast = useToast();
  const queryClient = useQueryClient();
  const departments = useDepartments();
  const mayTop = canEverywhere(me, "organization.department.manage");
  const mayPickHead = moduleOn(me, "people") && can(me, "people.employee.view");
  const [draft, setDraft] = useState({ name: "", code: "", description: "" });
  const [parent, setParent] = useState("");
  const [head, setHead] = useState<PersonRef | null>(null);
  const [problem, setProblem] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [created, setCreated] = useState<Department | null>(null);
  const total = 3;
  const steps = useSteps(
    total,
    (n) =>
      n === 1
        ? validateDepartmentBasics(draft)
        : n === 2
          ? validateDepartmentPlacement(parent)
          : {},
    setProblem,
  );
  const { step, setStep } = steps;
  const fieldMsg = (field: string) => problem[field] ?? fieldError(error, field);

  const parentId = parent === TOP ? "" : parent;
  const parentName = parentId
    ? departmentComboOptions(departments.data).find((o) => o.value === parentId)?.label
    : undefined;

  const nearby = useQuery({
    queryKey: ["employees", { suggest: "parent-department", parentId }],
    queryFn: () =>
      call(
        employeesList({
          query: { department: parentId, include_sub_departments: true, page_size: 50 },
        }),
      ),
    enabled: mayPickHead && Boolean(parentId),
    retry: false,
    staleTime: 30_000,
  });
  const groups = useMemo<SuggestionGroup[] | undefined>(
    () =>
      parentId && nearby.data
        ? [{ label: t("peopleInParentSuggestion"), people: nearby.data.results }]
        : undefined,
    [parentId, nearby.data],
  );

  function next() {
    if (steps.next()) setError(null);
  }

  async function submit() {
    if (steps.firstBad()) return;
    setBusy(true);
    setError(null);
    try {
      const made = await call(
        departmentsCreate({
          body: {
            name: draft.name.trim(),
            code: draft.code.trim(),
            description: draft.description.trim(),
            parent_id: parentId || null,
            head_id: head?.id ?? null,
          },
        }),
      );
      await queryClient.invalidateQueries({ queryKey: ["departments"] });
      toast(t("departmentCreated"));
      setCreated(made);
    } catch (caught) {
      setError(caught);
      const back = stepOfField(DEPARTMENT_STEP, caught);
      if (back) {
        steps.moveTo(back);
        steps.focusSoon();
      }
    }
    setBusy(false);
  }

  if (created) {
    return (
      <Page
        title={t("departmentCreatedTitle")}
        description={t("departmentCreatedBody", { name: created.name })}
      >
        <SectionCard>
          <ul className="result-list">
            <li className="result-ok">
              <CircleCheck size={18} aria-hidden="true" />
              {t("departmentCreated")}
            </li>
          </ul>
          <div className="form-actions form-actions-end">
            <ButtonLink to="/departments">{t("backToDepartments")}</ButtonLink>
            <Button onClick={onAnother}>{t("addAnotherDepartment")}</Button>
            <ButtonLink kind="primary" icon={Network} to={`/departments/${created.id}`}>
              {t("openDepartmentButton")}
            </ButtonLink>
          </div>
        </SectionCard>
      </Page>
    );
  }

  return (
    <Page
      title={t("newDepartment")}
      description={t("newDepartmentDescription")}
      back={{ to: "/departments", label: t("departments") }}
    >
      <Stepper
        step={step}
        labels={[t("stepBasics"), t("stepPlacement"), t("stepHeadReview")]}
        valid={steps.valid}
        reached={steps.reached}
        onSelect={steps.goTo}
      />
      <form
        noValidate
        className="form-sections"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (step < total) next();
          else void submit();
        }}
      >
        <ErrorBanner error={error} />
        <p className="step-count muted">{t("stepOf", { step, total })}</p>
        {step === 1 ? (
          <SectionCard title={t("sectionBasics")}>
            <div className="form-grid">
              <TextField
                label={t("name")}
                required
                value={draft.name}
                onChange={(e) => {
                  setDraft({ ...draft, name: e.target.value });
                  setProblem((p) => {
                    const rest = { ...p };
                    delete rest.name;
                    return rest;
                  });
                }}
                error={fieldMsg("name")}
              />
              <TextField
                label={t("code")}
                value={draft.code}
                onChange={(e) => setDraft({ ...draft, code: e.target.value })}
                error={fieldMsg("code")}
              />
              <TextField
                className="form-wide"
                label={t("description")}
                value={draft.description}
                onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                error={fieldMsg("description")}
              />
            </div>
          </SectionCard>
        ) : null}
        {step === 2 ? (
          <SectionCard title={t("sectionPlaceDepartment")}>
            <div className="form-grid">
              <DepartmentSelect
                label={t("parent")}
                required
                value={parent}
                onChange={(value) => {
                  setParent(value);
                  setProblem({});
                }}
                extra={mayTop ? [{ value: TOP, label: t("topLevel") }] : []}
                hint={t("parentHelp")}
                error={fieldMsg("parent_id")}
              />
            </div>
          </SectionCard>
        ) : null}
        {step === 3 ? (
          <>
            <SectionCard title={t("sectionHead")} description={t("headOptionalHelp")}>
              {mayPickHead ? (
                <div className="form-grid">
                  <EmployeePicker
                    label={t("headPicker")}
                    value={head}
                    onChange={setHead}
                    groups={groups}
                    error={fieldMsg("head_id")}
                  />
                </div>
              ) : (
                <p className="muted">{t("reviewNoHead")}</p>
              )}
            </SectionCard>
            <SectionCard title={t("sectionReview")}>
              <DetailList
                rows={[
                  { label: t("reviewName"), value: draft.name.trim() },
                  { label: t("code"), value: draft.code.trim() },
                  { label: t("description"), value: draft.description.trim() },
                  { label: t("reviewParent"), value: parentName ?? t("topLevel") },
                  { label: t("reviewHead"), value: head?.full_name ?? t("reviewNoHead") },
                ]}
              />
            </SectionCard>
          </>
        ) : null}
        <Navigation
          step={step}
          total={total}
          cancelTo="/departments"
          onBack={() => {
            setProblem({});
            setStep(step - 1);
          }}
          finish={t("createDepartment")}
          busy={busy}
        />
      </form>
    </Page>
  );
}

// --- branch ---------------------------------------------------------------------------------------

const BRANCH_STEP: Record<string, number> = {
  name: 1,
  code: 1,
  country: 2,
  city: 2,
  address: 2,
  phone: 2,
  head_id: 2,
};

export function BranchCreate() {
  const [run, setRun] = useState(0);
  return <BranchFlow key={run} onAnother={() => setRun((n) => n + 1)} />;
}

function BranchFlow({ onAnother }: { onAnother: () => void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const reference = useReferenceData();
  const [draft, setDraft] = useState({
    name: "",
    code: "",
    country: "",
    city: "",
    address: "",
    phone: "",
  });
  const { me } = useSession();
  const mayPickHead = moduleOn(me, "people") && can(me, "people.employee.view");
  const [head, setHead] = useState<PersonRef | null>(null);
  const [problem, setProblem] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [created, setCreated] = useState<Branch | null>(null);
  const total = 2;
  const steps = useSteps(
    total,
    (n) => (n === 1 ? validateBranchBasics(draft) : validateBranchLocation(draft)),
    setProblem,
  );
  const { step, setStep } = steps;
  const fieldMsg = (field: string) => problem[field] ?? fieldError(error, field);

  function next() {
    if (steps.next()) setError(null);
  }

  async function submit() {
    if (steps.firstBad()) return;
    setBusy(true);
    setError(null);
    try {
      const made = await call(
        branchesCreate({
          body: {
            ...draft,
            name: draft.name.trim(),
            code: draft.code.trim(),
            head_id: head?.id ?? null,
          },
        }),
      );
      await queryClient.invalidateQueries({ queryKey: ["branches"] });
      toast(t("branchCreated"));
      setCreated(made);
    } catch (caught) {
      setError(caught);
      const back = stepOfField(BRANCH_STEP, caught);
      if (back) {
        steps.moveTo(back);
        steps.focusSoon();
      }
    }
    setBusy(false);
  }

  if (created) {
    return (
      <Page
        title={t("branchCreatedTitle")}
        description={t("branchCreatedBody", { name: created.name })}
      >
        <SectionCard>
          <ul className="result-list">
            <li className="result-ok">
              <CircleCheck size={18} aria-hidden="true" />
              {t("branchCreated")}
            </li>
          </ul>
          <div className="form-actions form-actions-end">
            <ButtonLink to="/branches">{t("backToBranches")}</ButtonLink>
            <Button onClick={onAnother}>{t("addAnotherBranch")}</Button>
            <ButtonLink kind="primary" icon={MapPin} to={`/branches/${created.id}`}>
              {t("openBranchButton")}
            </ButtonLink>
          </div>
        </SectionCard>
      </Page>
    );
  }

  return (
    <Page
      title={t("newBranch")}
      description={t("newBranchDescription")}
      back={{ to: "/branches", label: t("branches") }}
    >
      <Stepper
        step={step}
        labels={[t("stepBasics"), t("stepLocation")]}
        valid={steps.valid}
        reached={steps.reached}
        onSelect={steps.goTo}
      />
      <form
        noValidate
        className="form-sections"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (step < total) next();
          else void submit();
        }}
      >
        <ErrorBanner error={error} />
        <p className="step-count muted">{t("stepOf", { step, total })}</p>
        {step === 1 ? (
          <SectionCard title={t("sectionBasics")}>
            <div className="form-grid">
              <TextField
                label={t("name")}
                required
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                error={fieldMsg("name")}
              />
              <TextField
                label={t("code")}
                value={draft.code}
                onChange={(e) => setDraft({ ...draft, code: e.target.value })}
                error={fieldMsg("code")}
              />
            </div>
          </SectionCard>
        ) : (
          <>
            <SectionCard title={t("sectionLocation")}>
              <div className="form-grid">
                <Combobox
                  label={t("country")}
                  value={draft.country}
                  onChange={(value) => setDraft((d) => ({ ...d, country: value }))}
                  options={countryOptions(reference.data)}
                  placeholder={t("selectCountry")}
                  clearable
                  error={fieldMsg("country")}
                />
                <TextField
                  label={t("city")}
                  value={draft.city}
                  onChange={(e) => setDraft({ ...draft, city: e.target.value })}
                  error={fieldMsg("city")}
                />
                <TextField
                  label={t("address")}
                  value={draft.address}
                  onChange={(e) => setDraft({ ...draft, address: e.target.value })}
                  error={fieldMsg("address")}
                />
                <PhoneField
                  label={t("phone")}
                  value={draft.phone}
                  defaultCountry={draft.country}
                  onChange={(value) => setDraft((d) => ({ ...d, phone: value }))}
                  error={fieldMsg("phone")}
                />
              </div>
            </SectionCard>
            {mayPickHead ? (
              <SectionCard title={t("branchHead")} description={t("branchHeadOptionalHelp")}>
                <div className="form-grid">
                  <EmployeePicker
                    label={t("branchHeadPicker")}
                    value={head}
                    onChange={setHead}
                    error={fieldMsg("head_id")}
                  />
                </div>
              </SectionCard>
            ) : null}
          </>
        )}
        <Navigation
          step={step}
          total={total}
          cancelTo="/branches"
          onBack={() => {
            setProblem({});
            setStep(step - 1);
          }}
          finish={t("createBranch")}
          busy={busy}
        />
      </form>
    </Page>
  );
}
