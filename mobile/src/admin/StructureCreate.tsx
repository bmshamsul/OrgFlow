/** Add department (three steps) and add branch (two steps), as on the web. */
import {
  branchesCreate,
  departmentsCreate,
  employeesList,
  type Branch,
  type Department,
} from "@orgflow/api-client";
import { CircleCheck } from "lucide-react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { useSession } from "../SessionContext";
import { useReferenceData } from "../referenceData";
import { t } from "../strings";
import { space, useTheme } from "../theme";
import {
  Body,
  Button,
  ErrorText,
  ListGroup,
  ListRow,
  Picker,
  PickerField,
  PhoneField,
  Screen,
  SectionCard,
  Snackbar,
  StepActions,
  Stepper,
  TextField,
} from "../ui";
import { call, errorText, fieldErrors, stepOfError, useLoad, type Outcome } from "./api";
import { departmentOptions, useDepartments } from "./data";
import { adminAccess } from "./permissions";
import { PersonPicker, type PersonRef, type Suggestion } from "./PersonPicker";
import { useSteps } from "./steps";
import {
  validateBranchBasics,
  validateBranchLocation,
  validateDepartmentBasics,
  validateDepartmentPlacement,
} from "./stepValidation";
import { TOP_LEVEL } from "./QuickCreate";

const DEPARTMENT_STEP: Record<number, string[]> = {
  1: ["name", "code", "description"],
  2: ["parent_id"],
  3: ["head_id"],
};
const BRANCH_STEP: Record<number, string[]> = {
  1: ["name", "code"],
  2: ["country", "city", "address", "phone", "head_id"],
};

export function DepartmentCreate() {
  const [run, setRun] = useState(0);
  const { parent } = useLocalSearchParams<{ parent?: string }>();
  return (
    <DepartmentFlow
      key={run}
      presetParent={parent ? String(parent) : ""}
      onAnother={() => setRun((n) => n + 1)}
    />
  );
}

function DepartmentFlow({
  presetParent,
  onAnother,
}: {
  presetParent: string;
  onAnother: () => void;
}) {
  const theme = useTheme();
  const { me } = useSession();
  const access = adminAccess(me);
  const departments = useDepartments();
  const [draft, setDraft] = useState({ name: "", code: "", description: "" });
  const [parent, setParent] = useState(presetParent);
  const [head, setHead] = useState<PersonRef | null>(null);
  const [pickParent, setPickParent] = useState(false);
  const [problem, setProblem] = useState<Record<string, string>>({});
  const steps = useSteps(
    3,
    (n) =>
      n === 1
        ? validateDepartmentBasics(draft)
        : n === 2
          ? validateDepartmentPlacement(parent)
          : {},
    setProblem,
  );
  const { step, setStep } = steps;
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<Department | null>(null);
  const [message, setMessage] = useState("");
  const fields = fieldErrors(failure);
  const fieldMsg = (field: string) => problem[field] ?? fields[field];
  const parentId = parent === TOP_LEVEL ? "" : parent;
  const options = [
    ...(access.departmentsEverywhere ? [{ key: TOP_LEVEL, label: t("topLevel") }] : []),
    ...departmentOptions(departments.data),
  ];
  const parentName = parentId ? options.find((o) => o.key === parentId)?.label : undefined;

  // People of the parent department are the likeliest heads.
  const nearby = useLoad(
    () =>
      call(
        employeesList({
          query: { department: parentId, include_sub_departments: true, page_size: 50 },
        }),
      ),
    `parent-${parentId}`,
    access.browsePeople && Boolean(parentId),
  );
  const suggestions: Suggestion[] = (nearby.data?.results ?? []).map((e) => ({
    person: {
      id: e.id,
      employee_code: e.employee_code,
      full_name: e.full_name,
      job_title: e.job_title,
      department: e.department,
      branch: e.branch,
    },
    reason: "",
  }));

  function next() {
    if (steps.next()) setFailure(null);
  }

  async function submit() {
    if (steps.firstBad()) return;
    setBusy(true);
    setFailure(null);
    const result = await call(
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
    setBusy(false);
    if (result.ok) {
      setMessage(t("departmentCreated"));
      setCreated(result.data);
    } else {
      setFailure(result);
      const back = stepOfError(result, DEPARTMENT_STEP);
      if (back) steps.moveTo(back);
    }
  }

  if (created)
    return (
      <Screen
        testID="department-created"
        overlay={<Snackbar message={message} onDismiss={() => setMessage("")} />}
      >
        <Body testID="created-title">{t("departmentCreatedBody", { name: created.name })}</Body>
        <SectionCard>
          <View style={styles.result}>
            <CircleCheck size={20} strokeWidth={1.75} color={theme.success} />
            <Body>{t("departmentCreated")}</Body>
          </View>
        </SectionCard>
        <Button
          label={t("openDepartmentButton")}
          onPress={() =>
            router.replace({ pathname: "/department/[id]", params: { id: created.id } })
          }
          testID="open-created"
        />
        <Button
          label={t("addAnotherDepartment")}
          kind="outlined"
          onPress={onAnother}
          testID="add-another"
        />
      </Screen>
    );

  return (
    <Screen testID="department-create">
      <Stepper
        step={step}
        labels={[t("stepBasics"), t("stepPlacement"), t("stepHeadReview")]}
        valid={steps.valid}
        reached={steps.reached}
        onSelect={steps.goTo}
      />
      {failure && !failure.ok && Object.keys(fields).length === 0 ? (
        <ErrorText testID="create-error">{errorText(failure)}</ErrorText>
      ) : null}
      {step === 1 ? (
        <SectionCard title={t("sectionBasics")}>
          <View style={styles.form}>
            <TextField
              label={t("name")}
              required
              value={draft.name}
              onChangeText={(v) => {
                setDraft({ ...draft, name: v });
                setProblem((p) => {
                  const rest = { ...p };
                  delete rest.name;
                  return rest;
                });
              }}
              autoCapitalize="words"
              error={fieldMsg("name")}
              testID="dept-name"
            />
            <TextField
              label={t("code")}
              value={draft.code}
              onChangeText={(v) => setDraft({ ...draft, code: v })}
              autoCapitalize="characters"
              error={fieldMsg("code")}
              testID="dept-code"
            />
            <TextField
              label={t("description")}
              value={draft.description}
              onChangeText={(v) => setDraft({ ...draft, description: v })}
              error={fieldMsg("description")}
              testID="dept-description"
            />
          </View>
        </SectionCard>
      ) : null}
      {step === 2 ? (
        <SectionCard title={t("sectionPlaceDepartment")}>
          <View style={styles.form}>
            <PickerField
              label={t("parentDepartment")}
              required
              value={options.find((o) => o.key === parent)?.label}
              placeholder={t("selectDepartment")}
              helper={t("parentHelp")}
              onPress={() => setPickParent(true)}
              error={fieldMsg("parent_id")}
              testID="parent-field"
            />
          </View>
        </SectionCard>
      ) : null}
      {step === 3 ? (
        <>
          <SectionCard title={t("sectionHead")}>
            <View style={styles.form}>
              <Body tone="secondary">{t("headOptionalHelp")}</Body>
              {access.browsePeople ? (
                <PersonPicker
                  label={t("headPicker")}
                  value={head}
                  onChange={setHead}
                  suggestions={suggestions}
                  suggestionsTitle={t("peopleInParentSuggestion")}
                  clearLabel={t("noHead")}
                  error={fieldMsg("head_id")}
                  testID="head-field"
                />
              ) : (
                <Body tone="secondary">{t("reviewNoHead")}</Body>
              )}
            </View>
          </SectionCard>
          <SectionCard title={t("sectionReview")} padded={false}>
            <ListGroup>
              <ListRow title={t("reviewName")} value={draft.name.trim()} />
              <ListRow title={t("code")} value={draft.code.trim()} />
              <ListRow title={t("description")} value={draft.description.trim()} />
              <ListRow title={t("reviewParent")} value={parentName ?? t("topLevel")} />
              <ListRow title={t("reviewHead")} value={head?.full_name ?? t("reviewNoHead")} />
            </ListGroup>
          </SectionCard>
        </>
      ) : null}
      <StepActions
        step={step}
        total={3}
        onBack={() => {
          setProblem({});
          setStep(step - 1);
        }}
        onNext={() => (step < 3 ? next() : void submit())}
        onCancel={() => router.back()}
        finishLabel={t("createDepartment")}
        busy={busy}
      />
      <Picker
        visible={pickParent}
        title={t("parentDepartment")}
        options={options}
        selected={parent || null}
        searchable
        searchPlaceholder={t("searchDepartments")}
        loading={departments.loading}
        onClose={() => setPickParent(false)}
        onSelect={(key) => {
          setParent(key ?? "");
          setProblem({});
          setPickParent(false);
        }}
        testID="picker-parent"
      />
    </Screen>
  );
}

export function BranchCreate() {
  const [run, setRun] = useState(0);
  return <BranchFlow key={run} onAnother={() => setRun((n) => n + 1)} />;
}

function BranchFlow({ onAnother }: { onAnother: () => void }) {
  const theme = useTheme();
  const { me } = useSession();
  const access = adminAccess(me);
  const reference = useReferenceData();
  const [draft, setDraft] = useState({
    name: "",
    code: "",
    country: "",
    city: "",
    address: "",
    phone: "",
  });
  const [head, setHead] = useState<PersonRef | null>(null);
  const [pickCountry, setPickCountry] = useState(false);
  const [problem, setProblem] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<Branch | null>(null);
  const [message, setMessage] = useState("");
  const steps = useSteps(
    2,
    (n) => (n === 1 ? validateBranchBasics(draft) : validateBranchLocation(draft)),
    setProblem,
  );
  const { step, setStep } = steps;
  const fields = fieldErrors(failure);
  const fieldMsg = (field: string) => problem[field] ?? fields[field];
  const countries = (reference?.countries ?? []).map((c) => ({ key: c.code, label: c.name }));
  const set = (key: keyof typeof draft, value: string) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setProblem((p) => {
      if (!(key in p)) return p;
      const rest = { ...p };
      delete rest[key];
      return rest;
    });
  };

  function next() {
    if (steps.next()) setFailure(null);
  }

  async function submit() {
    if (steps.firstBad()) return;
    setBusy(true);
    setFailure(null);
    const result = await call(
      branchesCreate({
        body: {
          ...draft,
          name: draft.name.trim(),
          code: draft.code.trim(),
          head_id: head?.id ?? null,
        },
      }),
    );
    setBusy(false);
    if (result.ok) {
      setMessage(t("branchCreated"));
      setCreated(result.data);
    } else {
      setFailure(result);
      const back = stepOfError(result, BRANCH_STEP);
      if (back) steps.moveTo(back);
    }
  }

  if (created)
    return (
      <Screen
        testID="branch-created"
        overlay={<Snackbar message={message} onDismiss={() => setMessage("")} />}
      >
        <Body testID="created-title">{t("branchCreatedBody", { name: created.name })}</Body>
        <SectionCard>
          <View style={styles.result}>
            <CircleCheck size={20} strokeWidth={1.75} color={theme.success} />
            <Body>{t("branchCreated")}</Body>
          </View>
        </SectionCard>
        <Button
          label={t("openBranchButton")}
          onPress={() => router.replace({ pathname: "/branch/[id]", params: { id: created.id } })}
          testID="open-created"
        />
        <Button
          label={t("addAnotherBranch")}
          kind="outlined"
          onPress={onAnother}
          testID="add-another"
        />
      </Screen>
    );

  return (
    <Screen testID="branch-create">
      <Stepper
        step={step}
        labels={[t("stepBasics"), t("stepLocation")]}
        valid={steps.valid}
        reached={steps.reached}
        onSelect={steps.goTo}
      />
      {failure && !failure.ok && Object.keys(fields).length === 0 ? (
        <ErrorText testID="create-error">{errorText(failure)}</ErrorText>
      ) : null}
      {step === 1 ? (
        <SectionCard title={t("sectionBasics")}>
          <View style={styles.form}>
            <TextField
              label={t("name")}
              required
              value={draft.name}
              onChangeText={(v) => set("name", v)}
              autoCapitalize="words"
              error={fieldMsg("name")}
              testID="branch-name"
            />
            <TextField
              label={t("code")}
              value={draft.code}
              onChangeText={(v) => set("code", v)}
              autoCapitalize="characters"
              error={fieldMsg("code")}
              testID="branch-code"
            />
          </View>
        </SectionCard>
      ) : (
        <SectionCard title={t("sectionLocation")}>
          <View style={styles.form}>
            <PickerField
              label={t("country")}
              value={countries.find((c) => c.key === draft.country)?.label}
              placeholder={t("selectCountry")}
              onPress={() => setPickCountry(true)}
              error={fieldMsg("country")}
              testID="branch-country"
            />
            <TextField
              label={t("city")}
              value={draft.city}
              onChangeText={(v) => set("city", v)}
              error={fieldMsg("city")}
              testID="branch-city"
            />
            <TextField
              label={t("address")}
              value={draft.address}
              onChangeText={(v) => set("address", v)}
              error={fieldMsg("address")}
              testID="branch-address"
            />
            <PhoneField
              label={t("phone")}
              value={draft.phone}
              onChange={(v) => set("phone", v)}
              reference={reference}
              defaultCountry={draft.country}
              error={fieldMsg("phone")}
              testID="branch-phone"
            />
            {access.browsePeople ? (
              <PersonPicker
                label={t("branchHeadPicker")}
                value={head}
                onChange={setHead}
                clearLabel={t("noHead")}
                placeholder={t("none")}
                error={fieldMsg("head_id")}
                helper={t("headOptionalHelp")}
                testID="head-field"
              />
            ) : null}
          </View>
        </SectionCard>
      )}
      <StepActions
        step={step}
        total={2}
        onBack={() => {
          setProblem({});
          setStep(1);
        }}
        onNext={() => (step < 2 ? next() : void submit())}
        onCancel={() => router.back()}
        finishLabel={t("createBranch")}
        busy={busy}
      />
      <Picker
        visible={pickCountry}
        title={t("country")}
        options={countries}
        selected={draft.country || null}
        clearLabel={draft.country ? t("none") : undefined}
        searchable
        onClose={() => setPickCountry(false)}
        onSelect={(key) => {
          set("country", key ?? "");
          setPickCountry(false);
        }}
        testID="picker-country"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  form: { gap: space.md },
  result: { flexDirection: "row", alignItems: "center", gap: space.sm },
});
