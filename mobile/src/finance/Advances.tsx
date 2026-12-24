/** Advances on the phone: mine, asking for one, one in detail (history, repayments, the actions the
 * server allows: pay, record a repayment, settle against an approved claim, withdraw, apply
 * again) and the advances of the people I may see. */
import { useOrgToday } from "../orgDate";
import {
  financeAdvancesMyCancel,
  financeAdvancesMyCreate,
  financeAdvancesMyPdf,
  financeAdvancesPdf,
  financeAdvancesMyResubmit,
  financeAdvancesPay,
  financeAdvancesRepay,
  financeAdvancesSettle,
} from "@orgflow/api-client";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { HandCoins, Plus } from "lucide-react-native";
import { useCallback, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { FormSheet } from "../admin/QuickCreate";
import { errorText, fieldErrors, useLoad, type Outcome } from "../admin/api";
import { addDays } from "../leave/common";
import { longDay, relativeTime } from "../format";
import { PrintPdfButton } from "../print/PrintPdf";
import { useSession } from "../SessionContext";
import { t } from "../strings";
import { space } from "../theme";
import {
  Button,
  ConfirmDialog,
  DateField,
  ErrorText,
  Fab,
  FilterChip,
  ListGroup,
  ListRow,
  Notice,
  PageHeader,
  RadioRow,
  Screen,
  SectionCard,
  SegmentedControl,
  Skeleton,
  Snackbar,
  TextField,
  Txt,
} from "../ui";
import { financeAccess } from "./access";
import {
  PAGE_SIZE,
  fcall,
  loadAdvance,
  loadMyAdvance,
  loadMyAdvances,
  loadPayableOf,
  loadTeamAdvances,
} from "./api";
import { FeedList, FinStatus, StatusFilter, statusLabel, usePageFeed } from "./Bits";
import { ADVANCE_STATUSES, METHODS, isAmount, money, num, type Advance, type Claim } from "./model";

function AdvanceRows({ rows, showEmployee }: { rows: Advance[]; showEmployee?: boolean }) {
  return (
    <ListGroup>
      {rows.map((a) => (
        <ListRow
          key={a.id}
          icon={HandCoins}
          title={a.purpose}
          subtitle={[
            a.number,
            showEmployee ? a.employee.full_name : null,
            money(a.amount, a.currency),
            statusLabel(a.status),
            a.overdue ? t("finOverdue") : null,
          ]
            .filter(Boolean)
            .join(" · ")}
          onPress={() => router.push({ pathname: "/finance/advance/[id]", params: { id: a.id } })}
          testID={`advance-${a.id}`}
        />
      ))}
    </ListGroup>
  );
}

export function MyAdvances() {
  const [status, setStatus] = useState("");
  const feed = usePageFeed<Advance>((page) => loadMyAdvances(page, status), status, PAGE_SIZE);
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
      testID="my-advances"
      refreshing={false}
      onRefresh={feed.reload}
      overlay={
        <Fab
          label={t("finNewAdvance")}
          icon={Plus}
          onPress={() => router.push("/finance/advances/new")}
          testID="advance-new"
        />
      }
    >
      <View style={styles.row}>
        <StatusFilter value={status} onChange={setStatus} statuses={ADVANCE_STATUSES} />
      </View>
      <SectionCard padded={false}>
        <FeedList feed={feed} empty={t("finNoAdvances")} testID="advances">
          {(rows) => <AdvanceRows rows={rows} />}
        </FeedList>
      </SectionCard>
    </Screen>
  );
}

export function TeamAdvances() {
  const [status, setStatus] = useState("");
  const [overdue, setOverdue] = useState(false);
  const feed = usePageFeed<Advance>(
    (page) => loadTeamAdvances(page, status, overdue),
    `${status}|${overdue}`,
    PAGE_SIZE,
  );
  return (
    <Screen testID="team-advances" refreshing={false} onRefresh={feed.reload}>
      <View style={styles.row}>
        <StatusFilter value={status} onChange={setStatus} statuses={ADVANCE_STATUSES} />
        <FilterChip
          label={t("finOverdueOnly")}
          value={overdue ? t("yes") : null}
          onPress={() => setOverdue((on) => !on)}
          testID="filter-overdue"
        />
      </View>
      <SectionCard padded={false}>
        <FeedList feed={feed} empty={t("finNoAdvances")} testID="advances">
          {(rows) => <AdvanceRows rows={rows} showEmployee />}
        </FeedList>
      </SectionCard>
    </Screen>
  );
}

/** Asking for an advance; with ``from`` it applies again after a rejection, starting from the old
 * request. */
export function AdvanceForm() {
  const orgDay = useOrgToday();
  const { from } = useLocalSearchParams<{ from?: string }>();
  const old = useLoad(() => loadMyAdvance(String(from)), String(from ?? ""), Boolean(from));
  const [form, setForm] = useState<{ purpose: string; amount: string; settleBy: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const loaded = old.data;
  const current =
    form ??
    (loaded
      ? { purpose: loaded.purpose, amount: loaded.amount, settleBy: addDays(orgDay, 30) }
      : { purpose: "", amount: "", settleBy: addDays(orgDay, 30) });
  const set = (patch: Partial<typeof current>) => setForm({ ...current, ...patch });

  async function send() {
    setBusy(true);
    setProblem("");
    setErrors({});
    const body = {
      purpose: current.purpose.trim(),
      amount: current.amount.trim(),
      expected_settlement_on: current.settleBy,
    };
    const result = from
      ? await fcall<Advance>(
          financeAdvancesMyResubmit({ path: { advance_id: String(from) }, body: body as never }),
        )
      : await fcall<Advance>(financeAdvancesMyCreate({ body: body as never }));
    setBusy(false);
    if (!result.ok) {
      setErrors(fieldErrors(result));
      setProblem(errorText(result));
      return;
    }
    router.replace({ pathname: "/finance/advance/[id]", params: { id: result.data.id } });
  }

  if (from && old.loading)
    return (
      <Screen testID="advance-form">
        <Skeleton height={160} />
      </Screen>
    );
  return (
    <Screen testID="advance-form">
      <TextField
        label={t("finAdvancePurpose")}
        value={current.purpose}
        maxLength={300}
        multiline
        onChangeText={(purpose) => set({ purpose })}
        error={errors.purpose}
        testID="advance-purpose"
      />
      <TextField
        label={t("finAdvanceAmount")}
        value={current.amount}
        keyboardType="decimal-pad"
        onChangeText={(amount) => set({ amount })}
        error={errors.amount}
        testID="advance-amount"
      />
      <DateField
        label={t("finSettleBy")}
        value={current.settleBy}
        onChange={(settleBy) => set({ settleBy })}
        error={errors.expected_settlement_on}
        helper={t("finSettleByHelp")}
        testID="advance-settle-by"
      />
      {problem ? <ErrorText testID="advance-error">{problem}</ErrorText> : null}
      <Button
        label={t("finSendAdvance")}
        busy={busy}
        onPress={() => void send()}
        testID="advance-send"
      />
    </Screen>
  );
}

// --- sheets for the people who manage advances ------------------------------------------------

type Sheet = "pay" | "repay" | "settle" | null;

function PayBody({ advance, onDone }: { advance: Advance; onDone: () => void }) {
  const today = useOrgToday();
  const [method, setMethod] = useState<string>("bank");
  const [paidOn, setPaidOn] = useState(today);
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const errors = fieldErrors(failure);
  async function pay() {
    setBusy(true);
    setFailure(null);
    const result = await fcall<Advance>(
      financeAdvancesPay({
        path: { advance_id: advance.id },
        body: { method, paid_on: paidOn, reference: reference.trim() } as never,
      }),
    );
    setBusy(false);
    if (!result.ok) setFailure(result);
    else onDone();
  }
  return (
    <>
      <Txt variant="body">{money(advance.amount, advance.currency)}</Txt>
      <SegmentedControl
        segments={METHODS.map((m) => ({
          key: m,
          label: t(`finMethod.${m}` as never),
          testID: `advance-method-${m}`,
        }))}
        value={method}
        onChange={setMethod}
      />
      <DateField
        label={t("finPaidOn")}
        value={paidOn}
        onChange={setPaidOn}
        error={errors.paid_on}
        testID="advance-pay-date"
      />
      <TextField
        label={t("finReference")}
        value={reference}
        maxLength={100}
        onChangeText={setReference}
        error={errors.reference}
        testID="advance-pay-reference"
      />
      {failure && !failure.ok ? (
        <ErrorText testID="advance-sheet-error">{errorText(failure)}</ErrorText>
      ) : null}
      <Button
        label={t("finPayNow")}
        busy={busy}
        onPress={() => void pay()}
        testID="advance-pay-confirm"
      />
    </>
  );
}

function RepayBody({ advance, onDone }: { advance: Advance; onDone: () => void }) {
  const today = useOrgToday();
  const [amount, setAmount] = useState(advance.outstanding);
  const [method, setMethod] = useState<string>("cash");
  const [date, setDate] = useState(today);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const errors = fieldErrors(failure);
  async function repay() {
    setBusy(true);
    setFailure(null);
    if (!isAmount(amount) || num(amount) <= 0) {
      setBusy(false);
      setFailure({
        ok: false,
        status: 400,
        code: "VALIDATION_ERROR",
        message: "",
        details: [{ field: "amount", code: "INVALID", message: t("finAmountInvalid") }],
      });
      return;
    }
    const result = await fcall<Advance>(
      financeAdvancesRepay({
        path: { advance_id: advance.id },
        body: { amount: amount.trim(), method, date, note: note.trim() } as never,
      }),
    );
    setBusy(false);
    if (!result.ok) setFailure(result);
    else onDone();
  }
  return (
    <>
      <Txt variant="secondary" tone="secondary">
        {t("finOutstandingIs", { amount: money(advance.outstanding, advance.currency) })}
      </Txt>
      <TextField
        label={t("finRepayAmount")}
        value={amount}
        keyboardType="decimal-pad"
        onChangeText={setAmount}
        error={errors.amount}
        testID="repay-amount"
      />
      <SegmentedControl
        segments={METHODS.map((m) => ({
          key: m,
          label: t(`finMethod.${m}` as never),
          testID: `repay-method-${m}`,
        }))}
        value={method}
        onChange={setMethod}
      />
      <DateField
        label={t("finRepayDate")}
        value={date}
        onChange={setDate}
        error={errors.date}
        testID="repay-date"
      />
      <TextField
        label={t("finPayNote")}
        value={note}
        maxLength={500}
        onChangeText={setNote}
        error={errors.note}
        testID="repay-note"
      />
      {failure && !failure.ok && !errors.amount ? (
        <ErrorText testID="advance-sheet-error">{errorText(failure)}</ErrorText>
      ) : null}
      <Button
        label={t("finRecordRepayment")}
        busy={busy}
        onPress={() => void repay()}
        testID="repay-confirm"
      />
    </>
  );
}

function SettleBody({ advance, onDone }: { advance: Advance; onDone: () => void }) {
  const claims = useLoad(() => loadPayableOf(advance.employee.id), advance.employee.id);
  const [chosen, setChosen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const rows: Claim[] = claims.data?.results ?? [];
  async function settle() {
    if (!chosen) return;
    setBusy(true);
    setFailure(null);
    const result = await fcall<Advance>(
      financeAdvancesSettle({
        path: { advance_id: advance.id },
        body: { claim_id: chosen } as never,
      }),
    );
    setBusy(false);
    if (!result.ok) setFailure(result);
    else onDone();
  }
  return (
    <>
      <Txt variant="secondary" tone="secondary">
        {t("finSettleHelp", { name: advance.employee.full_name })}
      </Txt>
      {claims.loading ? (
        <Skeleton height={80} />
      ) : claims.failed ? (
        <ErrorText>{t("finSettleLoadFailed")}</ErrorText>
      ) : rows.length === 0 ? (
        <Txt variant="body" testID="settle-none">
          {t("finSettleNone")}
        </Txt>
      ) : (
        rows.map((c) => (
          <RadioRow
            key={c.id}
            label={`${c.number} · ${c.title}`}
            help={money(c.due, c.currency)}
            checked={chosen === c.id}
            onChange={() => setChosen(c.id)}
            testID={`settle-claim-${c.id}`}
          />
        ))
      )}
      {failure && !failure.ok ? (
        <ErrorText testID="advance-sheet-error">{errorText(failure)}</ErrorText>
      ) : null}
      <Button
        label={t("finSettleNow")}
        busy={busy}
        missing={!chosen ? t("missingClaim") : null}
        onPress={() => void settle()}
        testID="settle-confirm"
      />
    </>
  );
}

export function AdvanceDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSession();
  const access = financeAccess(me);
  const loaded = useLoad<Advance>(async () => {
    if (access.myAdvances) {
      const own = await loadMyAdvance(id);
      if (own.ok || !(access.teamAdvances || access.manageAdvances)) return own;
    }
    return loadAdvance(id);
  }, id);
  const a = loaded.data;
  const own = Boolean(a && me?.employee && a.employee.id === me.employee.id);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function withdraw() {
    setBusy(true);
    setError("");
    const result = await fcall<Advance>(financeAdvancesMyCancel({ path: { advance_id: id } }));
    setBusy(false);
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    setConfirm(false);
    setMessage(t("finWithdrawn"));
    loaded.reload();
  }

  const done = (text: string) => {
    setSheet(null);
    setMessage(text);
    loaded.reload();
  };

  if (!a)
    return (
      <Screen testID="advance">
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
  return (
    <Screen
      testID="advance"
      overlay={
        <Snackbar message={message} onDismiss={() => setMessage("")} testID="advance-flash" />
      }
    >
      <PageHeader icon={HandCoins} title={a.purpose} subtitle={a.number}>
        <FinStatus status={a.status} />
      </PageHeader>
      {a.can_pay ? (
        <Button label={t("finPayAdvance")} onPress={() => setSheet("pay")} testID="advance-pay" />
      ) : null}
      {a.can_repay ? (
        <>
          <Button
            label={t("finRecordRepayment")}
            onPress={() => setSheet("repay")}
            testID="advance-repay"
          />
          <Button
            label={t("finSettleWithClaim")}
            kind="outlined"
            onPress={() => setSheet("settle")}
            testID="advance-settle"
          />
        </>
      ) : null}
      {a.can_resubmit ? (
        <Button
          label={t("finApplyAgain")}
          onPress={() => router.push({ pathname: "/finance/advances/new", params: { from: a.id } })}
          testID="advance-again"
        />
      ) : null}
      <PrintPdfButton
        id={a.id}
        name={`cash-advance-${a.number || "draft"}.pdf`}
        load={() =>
          own && access.myAdvances
            ? fcall<unknown>(
                financeAdvancesMyPdf({ path: { advance_id: a.id }, parseAs: "arrayBuffer" }),
              )
            : fcall<unknown>(
                financeAdvancesPdf({ path: { advance_id: a.id }, parseAs: "arrayBuffer" }),
              )
        }
        testID="advance-print"
      />
      {a.can_cancel ? (
        <Button
          label={t("finWithdraw")}
          kind="danger"
          onPress={() => {
            setError("");
            setConfirm(true);
          }}
          testID="advance-cancel"
        />
      ) : null}
      {a.overdue ? (
        <Notice tone="danger" testID="advance-overdue">
          {t("finAdvanceOverdue", { date: longDay(a.expected_settlement_on) ?? "" })}
        </Notice>
      ) : null}
      <SectionCard title={t("finDetails")} padded={false}>
        <ListGroup>
          <ListRow title={t("finBorrower")} value={a.employee.full_name} />
          <ListRow
            title={t("finAdvanceAmount")}
            value={money(a.amount, a.currency)}
            testID="advance-amount-row"
          />
          <ListRow
            title={t("finRepaid")}
            value={money(a.repaid, a.currency)}
            testID="advance-repaid-row"
          />
          <ListRow
            title={t("finOutstanding")}
            value={money(a.outstanding, a.currency)}
            testID="advance-outstanding-row"
          />
          <ListRow title={t("finSettleBy")} value={longDay(a.expected_settlement_on)} />
          {a.paid_on ? <ListRow title={t("finPaidOn")} value={longDay(a.paid_on)} /> : null}
          {a.paid_on && a.method ? (
            <ListRow
              title={t("finPayMethod")}
              value={[t(`finMethod.${a.method}` as never), a.paid_by?.name, a.reference]
                .filter(Boolean)
                .join(" · ")}
            />
          ) : null}
        </ListGroup>
      </SectionCard>
      {(a.repayments ?? []).length > 0 ? (
        <SectionCard title={t("finRepayments")} padded={false} testID="advance-repayments">
          <ListGroup>
            {(a.repayments ?? []).map((r) => (
              <ListRow
                key={r.id}
                title={money(r.amount, a.currency)}
                subtitle={[
                  longDay(r.date),
                  r.claim_number
                    ? t("finSettledAgainst", { number: r.claim_number })
                    : t(`finMethod.${r.method}` as never),
                  r.recorded_by_name,
                  r.note,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                chevron={false}
              />
            ))}
          </ListGroup>
        </SectionCard>
      ) : null}
      {a.approval_request_id && own ? (
        <Button
          label={t("finSeeApproval")}
          kind="outlined"
          onPress={() =>
            router.push({ pathname: "/approval/[id]", params: { id: a.approval_request_id ?? "" } })
          }
          testID="advance-approval"
        />
      ) : null}
      <SectionCard title={t("finHistory")} padded={false}>
        <ListGroup>
          {(a.history ?? []).map((h) => (
            <ListRow
              key={`${h.at}-${h.to_status}`}
              title={statusLabel(h.to_status)}
              subtitle={[h.by_name, relativeTime(h.at), h.note].filter(Boolean).join(" · ")}
              chevron={false}
            />
          ))}
        </ListGroup>
      </SectionCard>
      <ConfirmDialog
        visible={confirm}
        title={t("finWithdraw")}
        body={t("finWithdrawAdvanceBody")}
        confirmLabel={t("finWithdraw")}
        danger
        busy={busy}
        error={error}
        onConfirm={() => void withdraw()}
        onCancel={() => setConfirm(false)}
        testID="advance-confirm-cancel"
      />
      <FormSheet
        visible={sheet !== null}
        title={
          sheet === "pay"
            ? t("finPayAdvance")
            : sheet === "repay"
              ? t("finRecordRepayment")
              : t("finSettleWithClaim")
        }
        onClose={() => setSheet(null)}
        testID="advance-sheet"
      >
        {sheet === "pay" ? <PayBody advance={a} onDone={() => done(t("finPaid"))} /> : null}
        {sheet === "repay" ? (
          <RepayBody advance={a} onDone={() => done(t("finRepaymentSaved"))} />
        ) : null}
        {sheet === "settle" ? (
          <SettleBody advance={a} onDone={() => done(t("finSettled"))} />
        ) : null}
      </FormSheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: space.sm, flexWrap: "wrap" },
});
