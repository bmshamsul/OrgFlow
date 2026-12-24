/** Budgets on the phone: the budgets of the departments I may see with what has been spent, one
 * budget with a bar per allocation, and (for budget managers) creating a budget, changing its
 * allocations and opening or closing it. */
import {
  financeBudgetLinesAdd,
  financeBudgetLinesRemove,
  financeBudgetLinesRevise,
  financeBudgetsCreate,
  financeBudgetsUpdate,
} from "@orgflow/api-client";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { PiggyBank, Plus } from "lucide-react-native";
import { useCallback, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { FormSheet } from "../admin/QuickCreate";
import { PersonPicker, type PersonRef } from "../admin/PersonPicker";
import { departmentOptions, useDepartments } from "../admin/data";
import { errorText, fieldErrors, useLoad, type Outcome } from "../admin/api";
import { longDay } from "../format";
import { useSession } from "../SessionContext";
import { t } from "../strings";
import { space } from "../theme";
import {
  Button,
  ConfirmDialog,
  DateField,
  ErrorText,
  Fab,
  ListGroup,
  ListRow,
  PageHeader,
  Picker,
  PickerField,
  Screen,
  SectionCard,
  Skeleton,
  Snackbar,
  TextField,
  Txt,
  useTheme,
} from "../ui";
import { financeAccess } from "./access";
import { PAGE_SIZE, fcall, loadBudget, loadBudgets, loadCategories } from "./api";
import { FeedList, FinStatus, StatusFilter, UsageBar, usageWords, usePageFeed } from "./Bits";
import { isAmount, money, num, type Budget, type BudgetLine } from "./model";

const BUDGET_STATUSES = ["draft", "active", "closed"] as const;

const periodText = (b: { start_date: string; end_date: string }): string =>
  `${longDay(b.start_date)} – ${longDay(b.end_date)}`;

export function Budgets() {
  const { me } = useSession();
  const access = financeAccess(me);
  const [status, setStatus] = useState("");
  const feed = usePageFeed<Budget>((page) => loadBudgets(page, status), status, PAGE_SIZE);
  const reload = feed.reload;
  const seen = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (seen.current) reload();
      seen.current = true;
    }, [reload]),
  );
  return (
    <Screen
      testID="budgets"
      refreshing={false}
      onRefresh={feed.reload}
      overlay={
        access.budgetsManage ? (
          <Fab
            label={t("finNewBudget")}
            icon={Plus}
            onPress={() => router.push("/finance/budgets/new")}
            testID="budget-new"
          />
        ) : undefined
      }
    >
      <View style={styles.row}>
        <StatusFilter value={status} onChange={setStatus} statuses={BUDGET_STATUSES} />
      </View>
      <SectionCard padded={false}>
        <FeedList feed={feed} empty={t("finNoBudgets")} testID="budgets-list">
          {(rows) => (
            <ListGroup>
              {rows.map((b) => (
                <View key={b.id}>
                  <ListRow
                    icon={PiggyBank}
                    title={`${b.name} · ${b.department.name}`}
                    subtitle={[
                      periodText(b),
                      `${money(b.spent, b.currency)} / ${money(b.allocated, b.currency)}`,
                      usageWords(b.percent, b.state),
                    ].join(" · ")}
                    onPress={() =>
                      router.push({ pathname: "/finance/budget/[id]", params: { id: b.id } })
                    }
                    testID={`budget-${b.id}`}
                  />
                  <View style={styles.bar}>
                    <UsageBar
                      percent={b.percent}
                      allocated={b.allocated}
                      spent={b.spent}
                      state={b.state}
                    />
                  </View>
                </View>
              ))}
            </ListGroup>
          )}
        </FeedList>
      </SectionCard>
    </Screen>
  );
}

// --- creating ---------------------------------------------------------------------------------

export function BudgetForm() {
  const { me } = useSession();
  const departments = useDepartments();
  const year = new Date().getFullYear();
  const [name, setName] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [owner, setOwner] = useState<PersonRef | null>(null);
  const [start, setStart] = useState(`${year}-01-01`);
  const [end, setEnd] = useState(`${year}-12-31`);
  const [total, setTotal] = useState("");
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const options = departmentOptions(departments.data);
  const currency = me?.organization?.base_currency ?? "";

  async function save() {
    setBusy(true);
    setProblem("");
    setErrors({});
    if (total.trim() && (!isAmount(total) || num(total) < 0)) {
      setBusy(false);
      setErrors({ total: t("finAmountInvalid") });
      return;
    }
    const body: Record<string, unknown> = {
      name: name.trim(),
      department_id: departmentId,
      owner_id: owner?.id ?? null,
      start_date: start,
      end_date: end,
    };
    if (total.trim()) body.lines = [{ category_id: null, allocated: total.trim() }];
    const result = await fcall<Budget>(financeBudgetsCreate({ body: body as never }));
    setBusy(false);
    if (!result.ok) {
      setErrors(fieldErrors(result));
      setProblem(errorText(result));
      return;
    }
    router.replace({ pathname: "/finance/budget/[id]", params: { id: result.data.id } });
  }

  return (
    <Screen testID="budget-form">
      <TextField
        label={t("finBudgetName")}
        value={name}
        maxLength={150}
        onChangeText={setName}
        error={errors.name}
        testID="budget-name"
      />
      <PickerField
        label={t("department")}
        value={options.find((o) => o.key === departmentId)?.label ?? ""}
        onPress={() => setPicking(true)}
        error={errors.department_id}
        testID="budget-department"
      />
      <Picker
        visible={picking}
        title={t("department")}
        options={options}
        selected={departmentId || null}
        onClose={() => setPicking(false)}
        onSelect={(key) => {
          setPicking(false);
          if (key) setDepartmentId(key);
        }}
        testID="budget-department-picker"
      />
      <PersonPicker
        label={t("finBudgetOwner")}
        value={owner}
        onChange={setOwner}
        clearLabel={t("finNoOwner")}
        helper={t("finBudgetOwnerHelp")}
        error={errors.owner_id}
        testID="budget-owner"
      />
      <DateField
        label={t("finPeriodStart")}
        value={start}
        onChange={setStart}
        error={errors.start_date}
        testID="budget-start"
      />
      <DateField
        label={t("finPeriodEnd")}
        value={end}
        onChange={setEnd}
        error={errors.end_date}
        testID="budget-end"
      />
      <TextField
        label={t("finBudgetTotal", { currency })}
        value={total}
        keyboardType="decimal-pad"
        onChangeText={setTotal}
        error={errors.total ?? errors["lines.0.allocated"]}
        helper={t("finBudgetTotalHelp")}
        testID="budget-total"
      />
      {problem ? <ErrorText testID="budget-error">{problem}</ErrorText> : null}
      <Button
        label={t("finCreateBudget")}
        busy={busy}
        onPress={() => void save()}
        testID="budget-create"
      />
    </Screen>
  );
}

// --- one budget -------------------------------------------------------------------------------

type Sheet = { kind: "line"; line: BudgetLine } | { kind: "add" } | { kind: "edit" } | null;

function LineBody({
  budget,
  line,
  onDone,
}: {
  budget: Budget;
  line: BudgetLine | null;
  onDone: (message: string) => void;
}) {
  const categories = useLoad(() => loadCategories(false), "budget-categories", line === null);
  const [categoryId, setCategoryId] = useState<string>("");
  const [picking, setPicking] = useState(false);
  const [allocated, setAllocated] = useState(line?.allocated ?? "");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const errors = fieldErrors(failure);
  const needsReason = budget.status !== "draft";
  const used = new Set(budget.lines.map((l) => l.category_id ?? "overall"));
  const choices = [
    ...(used.has("overall") ? [] : [{ key: "overall", label: t("finOverall") }]),
    ...(categories.data ?? [])
      .filter((c) => !used.has(c.id))
      .map((c) => ({ key: c.id, label: c.name })),
  ];

  async function save() {
    setFailure(null);
    if (!isAmount(allocated) && allocated.trim() !== "0") {
      setFailure(bad("allocated", t("finAmountInvalid")));
      return;
    }
    if (needsReason && !reason.trim()) {
      setFailure(bad("reason", t("finReasonNeeded")));
      return;
    }
    setBusy(true);
    const body = {
      allocated: allocated.trim(),
      ...(reason.trim() ? { reason: reason.trim() } : {}),
    };
    const result = line
      ? await fcall<Budget>(
          financeBudgetLinesRevise({
            path: { budget_id: budget.id, line_id: line.id },
            body: body as never,
          }),
        )
      : await fcall<Budget>(
          financeBudgetLinesAdd({
            path: { budget_id: budget.id },
            body: {
              ...body,
              category_id: categoryId && categoryId !== "overall" ? categoryId : null,
            } as never,
          }),
        );
    setBusy(false);
    if (!result.ok) setFailure(result);
    else onDone(t("finBudgetSaved"));
  }

  async function remove() {
    if (!line) return;
    setFailure(null);
    if (needsReason && !reason.trim()) {
      setFailure(bad("reason", t("finReasonNeeded")));
      return;
    }
    setBusy(true);
    const result = await fcall<Budget>(
      financeBudgetLinesRemove({
        path: { budget_id: budget.id, line_id: line.id },
        body: (reason.trim() ? { reason: reason.trim() } : {}) as never,
      }),
    );
    setBusy(false);
    if (!result.ok) setFailure(result);
    else onDone(t("finLineRemoved"));
  }

  return (
    <>
      {line ? (
        <Txt variant="body">{line.category_name ?? t("finOverall")}</Txt>
      ) : (
        <>
          <PickerField
            label={t("finCategory")}
            value={choices.find((c) => c.key === categoryId)?.label ?? ""}
            onPress={() => setPicking(true)}
            error={errors.category_id}
            testID="line-category"
          />
          <Picker
            visible={picking}
            title={t("finCategory")}
            options={choices}
            selected={categoryId || null}
            onClose={() => setPicking(false)}
            onSelect={(key) => {
              setPicking(false);
              if (key) setCategoryId(key);
            }}
            testID="line-category-picker"
          />
        </>
      )}
      <TextField
        label={t("finAllocated", { currency: budget.currency })}
        value={allocated}
        keyboardType="decimal-pad"
        onChangeText={setAllocated}
        error={errors.allocated}
        testID="line-allocated"
      />
      <TextField
        label={needsReason ? t("finReason") : t("finReasonOptional")}
        value={reason}
        maxLength={300}
        onChangeText={setReason}
        error={errors.reason}
        helper={needsReason ? t("finReasonHelp") : undefined}
        testID="line-reason"
      />
      {failure && !failure.ok && Object.keys(errors).length === 0 ? (
        <ErrorText testID="line-error">{errorText(failure)}</ErrorText>
      ) : null}
      <Button
        label={t("save")}
        busy={busy}
        missing={!line && !categoryId ? t("missingCategory") : null}
        onPress={() => void save()}
        testID="line-save"
      />
      {line ? (
        <Button
          label={t("finRemoveLine")}
          kind="danger"
          disabled={busy}
          onPress={() => void remove()}
          testID="line-remove"
        />
      ) : null}
    </>
  );
}

const bad = (field: string, message: string): Outcome<unknown> => ({
  ok: false,
  status: 400,
  code: "VALIDATION_ERROR",
  message: "",
  details: [{ field, code: "INVALID", message }],
});

function EditBody({ budget, onDone }: { budget: Budget; onDone: () => void }) {
  const [name, setName] = useState(budget.name);
  const [owner, setOwner] = useState<PersonRef | null>(
    budget.owner ? { id: budget.owner.id, full_name: budget.owner.full_name } : null,
  );
  const [start, setStart] = useState(budget.start_date);
  const [end, setEnd] = useState(budget.end_date);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const errors = fieldErrors(failure);
  async function save() {
    setBusy(true);
    setFailure(null);
    const body: Record<string, unknown> = { name: name.trim(), owner_id: owner?.id ?? null };
    if (budget.status === "draft") {
      body.start_date = start;
      body.end_date = end;
    }
    const result = await fcall<Budget>(
      financeBudgetsUpdate({ path: { budget_id: budget.id }, body: body as never }),
    );
    setBusy(false);
    if (!result.ok) setFailure(result);
    else onDone();
  }
  return (
    <>
      <TextField
        label={t("finBudgetName")}
        value={name}
        maxLength={150}
        onChangeText={setName}
        error={errors.name}
        testID="budget-edit-name"
      />
      <PersonPicker
        label={t("finBudgetOwner")}
        value={owner}
        onChange={setOwner}
        clearLabel={t("finNoOwner")}
        error={errors.owner_id}
        testID="budget-edit-owner"
      />
      {budget.status === "draft" ? (
        <>
          <DateField
            label={t("finPeriodStart")}
            value={start}
            onChange={setStart}
            error={errors.start_date}
            testID="budget-edit-start"
          />
          <DateField
            label={t("finPeriodEnd")}
            value={end}
            onChange={setEnd}
            error={errors.end_date}
            testID="budget-edit-end"
          />
        </>
      ) : null}
      {failure && !failure.ok && Object.keys(errors).length === 0 ? (
        <ErrorText testID="budget-edit-error">{errorText(failure)}</ErrorText>
      ) : null}
      <Button label={t("save")} busy={busy} onPress={() => void save()} testID="budget-edit-save" />
    </>
  );
}

function LineCard({
  line,
  currency,
  onPress,
}: {
  line: BudgetLine;
  currency: string;
  onPress?: () => void;
}) {
  return (
    <View>
      <ListRow
        title={line.category_name ?? t("finOverall")}
        subtitle={[
          `${money(line.spent, currency)} / ${money(line.allocated, currency)}`,
          usageWords(line.percent, line.state),
          num(line.committed) > 0
            ? t("finWaitingAmount", { amount: money(line.committed, currency) })
            : null,
        ]
          .filter(Boolean)
          .join(" · ")}
        onPress={onPress}
        chevron={Boolean(onPress)}
        testID={`budget-line-${line.id}`}
      />
      <View style={styles.bar}>
        <UsageBar
          percent={line.percent}
          allocated={line.allocated}
          spent={line.spent}
          state={line.state}
        />
      </View>
    </View>
  );
}

export function BudgetDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSession();
  const access = financeAccess(me);
  const theme = useTheme();
  const loaded = useLoad(() => loadBudget(id), id);
  const b = loaded.data;
  const [sheet, setSheet] = useState<Sheet>(null);
  const [closing, setClosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function setStatus(status: "active" | "closed") {
    setBusy(true);
    setError("");
    const result = await fcall<Budget>(
      financeBudgetsUpdate({ path: { budget_id: id }, body: { status } as never }),
    );
    setBusy(false);
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    setClosing(false);
    setMessage(t("finBudgetSaved"));
    loaded.reload();
  }

  if (!b)
    return (
      <Screen testID="budget">
        {loaded.failed ? (
          <>
            <ErrorText>{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={loaded.reload} />
          </>
        ) : (
          <Skeleton height={200} />
        )}
      </Screen>
    );
  const manage = access.budgetsManage;
  return (
    <Screen
      testID="budget"
      overlay={
        <Snackbar message={message} onDismiss={() => setMessage("")} testID="budget-flash" />
      }
    >
      <PageHeader
        icon={PiggyBank}
        title={b.name}
        subtitle={`${b.department.name} · ${periodText(b)}`}
      >
        <FinStatus status={b.status} />
      </PageHeader>
      <SectionCard title={t("finUsage")} testID="budget-summary">
        <View style={styles.summary}>
          <Txt variant="sectionTitle" testID="budget-spent-text">
            {`${money(b.spent, b.currency)} / ${money(b.allocated, b.currency)}`}
          </Txt>
          <UsageBar
            percent={b.percent}
            allocated={b.allocated}
            spent={b.spent}
            state={b.state}
            testID="budget-bar"
          />
          <Txt
            variant="secondary"
            style={{ color: b.state === "over" ? theme.danger : theme.textSecondary }}
            testID="budget-words"
          >
            {usageWords(b.percent, b.state)}
          </Txt>
          <Txt variant="secondary" tone="secondary">
            {t("finRemainingWaiting", {
              remaining: money(b.remaining, b.currency),
              waiting: money(b.committed, b.currency),
            })}
          </Txt>
        </View>
      </SectionCard>
      {manage ? (
        <>
          {b.status !== "active" ? (
            <Button
              label={b.status === "closed" ? t("finReopenBudget") : t("finActivateBudget")}
              busy={busy}
              onPress={() => void setStatus("active")}
              testID="budget-activate"
            />
          ) : (
            <Button
              label={t("finCloseBudget")}
              kind="outlined"
              onPress={() => {
                setError("");
                setClosing(true);
              }}
              testID="budget-close"
            />
          )}
          <Button
            label={t("finEditBudget")}
            kind="outlined"
            onPress={() => setSheet({ kind: "edit" })}
            testID="budget-edit"
          />
        </>
      ) : null}
      {error && !closing ? <ErrorText testID="budget-action-error">{error}</ErrorText> : null}
      <SectionCard title={t("finAllocations")} padded={false} testID="budget-lines">
        {b.lines.length === 0 ? (
          <View style={styles.pad}>
            <Txt variant="secondary" tone="muted">
              {t("finNoLines")}
            </Txt>
          </View>
        ) : (
          <ListGroup>
            {b.lines.map((line) => (
              <LineCard
                key={line.id}
                line={line}
                currency={b.currency}
                onPress={manage ? () => setSheet({ kind: "line", line }) : undefined}
              />
            ))}
          </ListGroup>
        )}
        {manage ? (
          <View style={styles.pad}>
            <Button
              label={t("finAddLine")}
              kind="outlined"
              icon={Plus}
              onPress={() => setSheet({ kind: "add" })}
              testID="budget-add-line"
            />
          </View>
        ) : null}
      </SectionCard>
      {b.owner ? (
        <SectionCard padded={false}>
          <ListGroup>
            <ListRow title={t("finBudgetOwner")} value={b.owner.full_name} />
          </ListGroup>
        </SectionCard>
      ) : null}
      {(b.revisions ?? []).length > 0 ? (
        <SectionCard title={t("finRevisions")} padded={false}>
          <ListGroup>
            {(b.revisions ?? []).map((r) => (
              <ListRow
                key={r.id}
                title={`${r.category_name ?? t("finOverall")}: ${
                  r.previous_amount === null ? "–" : money(r.previous_amount, b.currency)
                } → ${r.new_amount === null ? "–" : money(r.new_amount, b.currency)}`}
                subtitle={[r.by_name, r.reason].filter(Boolean).join(" · ")}
                chevron={false}
              />
            ))}
          </ListGroup>
        </SectionCard>
      ) : null}
      <ConfirmDialog
        visible={closing}
        title={t("finCloseBudget")}
        body={t("finCloseBody")}
        confirmLabel={t("finCloseBudget")}
        busy={busy}
        error={error}
        onConfirm={() => void setStatus("closed")}
        onCancel={() => setClosing(false)}
        testID="budget-confirm-close"
      />
      <FormSheet
        visible={sheet !== null}
        title={
          sheet?.kind === "edit"
            ? t("finEditBudget")
            : sheet?.kind === "add"
              ? t("finAddLine")
              : t("finEditLine")
        }
        onClose={() => setSheet(null)}
        testID="budget-sheet"
      >
        {sheet?.kind === "edit" ? (
          <EditBody
            budget={b}
            onDone={() => {
              setSheet(null);
              setMessage(t("finBudgetSaved"));
              loaded.reload();
            }}
          />
        ) : sheet ? (
          <LineBody
            key={sheet.kind === "line" ? sheet.line.id : "add"}
            budget={b}
            line={sheet.kind === "line" ? sheet.line : null}
            onDone={(text) => {
              setSheet(null);
              setMessage(text);
              loaded.reload();
            }}
          />
        ) : null}
      </FormSheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: space.sm, flexWrap: "wrap" },
  pad: { padding: space.lg, gap: space.md },
  bar: { paddingHorizontal: space.lg, paddingBottom: space.md },
  summary: { gap: space.sm },
});
