/** Expense claims on the phone: my claims, a new one with items and receipts, one in detail (items,
 * history, the actions the server allows), the claims of the people I may see and paying approved
 * claims. */
import { useParamSearch, useParamState } from "../paramState";
import { useOrgToday } from "../orgDate";
import {
  financeExpensesMyCancel,
  financeExpensesMyCreate,
  financeExpensesMyDelete,
  financeExpensesMyPdf,
  financeExpensesPdf,
  financeExpensesMyResubmit,
  financeExpensesMySubmit,
  financeExpensesMyUpdate,
  financeReimbursementsPay,
  financeReimbursementsPdf,
} from "@orgflow/api-client";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { Plus, Receipt as ReceiptIcon, TriangleAlert, Trash2 } from "lucide-react-native";
import { useCallback, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { FormSheet } from "../admin/QuickCreate";
import { errorText, fieldErrors, useLoad, type Outcome } from "../admin/api";
import { FileInput } from "../hr/FileInput";
import { AttachmentRow } from "../leave/Attachments";
import { longDay, relativeTime } from "../format";
import { PrintPdfButton } from "../print/PrintPdf";
import { useSession } from "../SessionContext";
import { t } from "../strings";
import { space } from "../theme";
import {
  Button,
  CheckRow,
  ConfirmDialog,
  DateField,
  ErrorText,
  Fab,
  ListGroup,
  ListRow,
  Notice,
  PageHeader,
  Picker,
  PickerField,
  Screen,
  SearchField,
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
  loadCategories,
  loadClaim,
  loadMyClaim,
  loadMyClaims,
  loadPayable,
  loadPayments,
  loadTeamClaims,
} from "./api";
import { FeedList, FinStatus, StatusFilter, statusLabel, usePageFeed } from "./Bits";
import {
  CLAIM_STATUSES,
  MAX_ITEMS,
  METHODS,
  blankItem,
  isAmount,
  itemFrom,
  itemPayload,
  itemsTotal,
  money,
  needsReceipt,
  num,
  type Category,
  type Claim,
  type ItemDraft,
  type Payment,
} from "./model";

const RECEIPT_PURPOSE = "finance.receipt";

function ClaimRows({ rows, showEmployee }: { rows: Claim[]; showEmployee?: boolean }) {
  return (
    <ListGroup>
      {rows.map((c) => (
        <ListRow
          key={c.id}
          icon={ReceiptIcon}
          title={c.title}
          subtitle={[
            c.number || t("finDraftNumber"),
            showEmployee ? c.employee.full_name : null,
            money(c.total, c.currency),
            statusLabel(c.status),
            c.over_budget ? t("finOverBudgetShort") : null,
          ]
            .filter(Boolean)
            .join(" · ")}
          onPress={() => router.push({ pathname: "/finance/expense/[id]", params: { id: c.id } })}
          testID={`claim-${c.id}`}
        />
      ))}
    </ListGroup>
  );
}

export function MyClaims() {
  const [status, setStatus] = useParamState("status");
  const feed = usePageFeed<Claim>((page) => loadMyClaims(page, status), status, PAGE_SIZE);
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
      testID="my-claims"
      refreshing={false}
      onRefresh={feed.reload}
      overlay={
        <Fab
          label={t("finNewClaim")}
          icon={Plus}
          onPress={() => router.push("/finance/expenses/new")}
          testID="claim-new"
        />
      }
    >
      <View style={styles.row}>
        <StatusFilter value={status} onChange={setStatus} statuses={CLAIM_STATUSES} />
      </View>
      <SectionCard padded={false}>
        <FeedList feed={feed} empty={t("finNoClaims")} testID="claims">
          {(rows) => <ClaimRows rows={rows} />}
        </FeedList>
      </SectionCard>
    </Screen>
  );
}

export function TeamClaims() {
  const [status, setStatus] = useParamState("status");
  const [text, setText] = useParamSearch("q");
  const feed = usePageFeed<Claim>(
    (page) => loadTeamClaims(page, status, text.trim()),
    `${status}|${text.trim()}`,
    PAGE_SIZE,
  );
  return (
    <Screen testID="team-claims" refreshing={false} onRefresh={feed.reload}>
      <SearchField
        value={text}
        onChangeText={setText}
        placeholder={t("finSearchClaims")}
        testID="claims-search"
      />
      <View style={styles.row}>
        <StatusFilter
          value={status}
          onChange={setStatus}
          statuses={CLAIM_STATUSES.filter((s) => s !== "draft")}
        />
      </View>
      <SectionCard padded={false}>
        <FeedList feed={feed} empty={t("finNoClaims")} testID="claims">
          {(rows) => <ClaimRows rows={rows} showEmployee />}
        </FeedList>
      </SectionCard>
    </Screen>
  );
}

// --- the form ---------------------------------------------------------------------------------

function ItemBody({
  start,
  categories,
  onSave,
  onRemove,
}: {
  start: ItemDraft;
  categories: Category[];
  onSave: (item: ItemDraft) => void;
  onRemove: (() => void) | null;
}) {
  const [item, setItem] = useState(start);
  const [picking, setPicking] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const category = categories.find((c) => c.id === item.categoryId);
  const set = (patch: Partial<ItemDraft>) => setItem((i) => ({ ...i, ...patch }));
  const shown = item.receipt ?? (item.kept.length > 0 && !item.dropped ? item.kept[0] : null);
  const today = useOrgToday();

  function done() {
    const found: Record<string, string> = {};
    if (!item.date) found.date = t("finFieldRequired");
    else if (item.date > today) found.date = t("finDateFuture");
    if (!item.categoryId) found.category = t("finChooseCategory");
    if (!item.description.trim()) found.description = t("finFieldRequired");
    if (!isAmount(item.amount) || num(item.amount) <= 0) found.amount = t("finAmountInvalid");
    if (needsReceipt(category, item))
      found.receipt = t("finReceiptNeeded", {
        amount: money(category?.requires_receipt_above ?? "0", ""),
      });
    setErrors(found);
    if (Object.keys(found).length === 0) onSave(item);
  }

  return (
    <>
      <DateField
        label={t("finItemDate")}
        value={item.date}
        onChange={(date) => set({ date })}
        error={errors.date}
        testID="item-date"
      />
      <PickerField
        label={t("finCategory")}
        value={category?.name ?? ""}
        onPress={() => setPicking(true)}
        error={errors.category}
        testID="item-category"
      />
      <Picker
        visible={picking}
        title={t("finCategory")}
        options={categories.map((c) => ({ key: c.id, label: c.name }))}
        selected={item.categoryId || null}
        onClose={() => setPicking(false)}
        onSelect={(key) => {
          setPicking(false);
          if (key) set({ categoryId: key });
        }}
        testID="item-category-picker"
      />
      <TextField
        label={t("finItemDescription")}
        value={item.description}
        maxLength={300}
        onChangeText={(description) => set({ description })}
        error={errors.description}
        testID="item-description"
      />
      <TextField
        label={t("finItemAmount")}
        value={item.amount}
        keyboardType="decimal-pad"
        onChangeText={(amount) => set({ amount })}
        error={errors.amount}
        helper={
          category?.requires_receipt_above
            ? t("finReceiptAbove", { amount: money(category.requires_receipt_above, "") })
            : undefined
        }
        testID="item-amount"
      />
      <FileInput
        label={t("finReceipt")}
        purpose={RECEIPT_PURPOSE}
        value={shown}
        onChange={(file) =>
          set(
            file
              ? { receipt: file, dropped: false }
              : { receipt: null, dropped: item.kept.length > 0 },
          )
        }
        onBusy={setUploading}
        error={errors.receipt}
        testID="item-receipt"
      />
      <Button label={t("finItemDone")} disabled={uploading} onPress={done} testID="item-done" />
      {onRemove ? (
        <Button
          label={t("finItemRemove")}
          kind="danger"
          icon={Trash2}
          onPress={onRemove}
          testID="item-remove"
        />
      ) : null}
    </>
  );
}

function itemLine(item: ItemDraft, categories: Category[], currency: string): string {
  const category = categories.find((c) => c.id === item.categoryId);
  const hasReceipt = item.receipt !== null || (item.kept.length > 0 && !item.dropped);
  return [
    longDay(item.date),
    category?.name,
    money(item.amount, currency),
    hasReceipt ? t("finReceiptAttached") : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** A new claim (no ``id``) or a draft being edited. */
export function ClaimForm() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { me } = useSession();
  const orgDay = useOrgToday();
  const currency = me?.organization?.base_currency ?? "";
  const cats = useLoad(() => loadCategories(false), "categories");
  const existing = useLoad(() => loadMyClaim(String(id)), String(id ?? ""), Boolean(id));
  const [form, setForm] = useState<{ title: string; notes: string; items: ItemDraft[] } | null>(
    null,
  );
  const [sheet, setSheet] = useState<{ item: ItemDraft; index: number | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const counter = useRef(0);
  const madeRef = useRef<string | null>(null);

  const loaded = existing.data;
  const current =
    form ??
    (loaded
      ? { title: loaded.title, notes: loaded.notes, items: loaded.items.map(itemFrom) }
      : { title: "", notes: "", items: [] as ItemDraft[] });
  const set = (patch: Partial<typeof current>) => setForm({ ...current, ...patch });
  const categories = cats.data ?? [];
  const draftId = id ? String(id) : madeRef.current;

  async function save(send: boolean) {
    setBusy(true);
    setProblem("");
    setErrors({});
    const body = {
      title: current.title.trim(),
      notes: current.notes.trim(),
      items: current.items.map(itemPayload),
    };
    let made: Outcome<Claim>;
    if (!draftId && send) {
      made = await fcall<Claim>(
        financeExpensesMyCreate({ body: { ...body, submit: true } as never }),
      );
    } else if (!draftId) {
      made = await fcall<Claim>(financeExpensesMyCreate({ body: body as never }));
    } else {
      made = await fcall<Claim>(
        financeExpensesMyUpdate({ path: { claim_id: draftId }, body: body as never }),
      );
    }
    if (!made.ok) {
      setBusy(false);
      setErrors(fieldErrors(made));
      setProblem(errorText(made));
      return;
    }
    madeRef.current = made.data.id;
    // Start the next press from the saved draft: its items have ids and their receipts are
    // linked, so a refused send never sends those receipts a second time.
    setForm({ ...current, items: made.data.items.map(itemFrom) });
    if (send && draftId) {
      const sent = await fcall<Claim>(
        financeExpensesMySubmit({ path: { claim_id: made.data.id } }),
      );
      if (!sent.ok) {
        setBusy(false);
        setErrors(fieldErrors(sent));
        setProblem(errorText(sent));
        return;
      }
    }
    setBusy(false);
    router.replace({ pathname: "/finance/expense/[id]", params: { id: made.data.id } });
  }

  const itemErrors = (index: number): string[] =>
    Object.entries(errors)
      .filter(([key]) => key.startsWith(`items.${index}.`))
      .map(([, message]) => message);

  if (cats.loading || (id && existing.loading))
    return (
      <Screen testID="claim-form">
        <Skeleton height={200} />
      </Screen>
    );
  return (
    <Screen testID="claim-form">
      <TextField
        label={t("finClaimTitle")}
        value={current.title}
        maxLength={200}
        onChangeText={(title) => set({ title })}
        error={errors.title}
        testID="claim-title"
      />
      <TextField
        label={t("finClaimNotes")}
        value={current.notes}
        multiline
        numberOfLines={3}
        textAlignVertical="top"
        onChangeText={(notes) => set({ notes })}
        error={errors.notes}
        testID="claim-notes"
      />
      <SectionCard title={t("finItems")} padded={false} testID="claim-items">
        {current.items.length === 0 ? (
          <View style={styles.pad}>
            <Txt variant="secondary" tone="muted" testID="claim-items-none">
              {t("finItemsNone")}
            </Txt>
          </View>
        ) : (
          <ListGroup>
            {current.items.map((item, index) => (
              <View key={item.key}>
                <ListRow
                  title={item.description || t("finItemUntitled")}
                  subtitle={itemLine(item, categories, currency)}
                  onPress={() => setSheet({ item, index })}
                  testID={`claim-item-${index}`}
                />
                {itemErrors(index).map((message) => (
                  <View key={message} style={styles.itemError}>
                    <ErrorText testID={`claim-item-error-${index}`}>{message}</ErrorText>
                  </View>
                ))}
              </View>
            ))}
            <ListRow
              title={t("finTotal")}
              value={money(itemsTotal(current.items).toFixed(2), currency)}
              chevron={false}
              testID="claim-total"
            />
          </ListGroup>
        )}
        <View style={styles.pad}>
          {errors.items ? <ErrorText>{errors.items}</ErrorText> : null}
          <Button
            label={t("finAddItem")}
            kind="outlined"
            icon={Plus}
            disabled={current.items.length >= MAX_ITEMS}
            onPress={() => {
              counter.current += 1;
              setSheet({ item: blankItem(`new-${counter.current}`, orgDay), index: null });
            }}
            testID="claim-add-item"
          />
        </View>
      </SectionCard>
      {problem ? <ErrorText testID="claim-error">{problem}</ErrorText> : null}
      <Button
        label={t("finSend")}
        busy={busy}
        onPress={() => void save(true)}
        testID="claim-send"
      />
      <Button
        label={t("finSaveDraft")}
        kind="outlined"
        disabled={busy}
        onPress={() => void save(false)}
        testID="claim-save"
      />
      <FormSheet
        visible={sheet !== null}
        title={sheet?.index === null ? t("finAddItem") : t("finEditItem")}
        onClose={() => setSheet(null)}
        testID="item-sheet"
      >
        {sheet ? (
          <ItemBody
            key={sheet.item.key}
            start={sheet.item}
            categories={categories}
            onSave={(item) => {
              set({
                items:
                  sheet.index === null
                    ? [...current.items, item]
                    : current.items.map((x, i) => (i === sheet.index ? item : x)),
              });
              setSheet(null);
            }}
            onRemove={
              sheet.index === null
                ? null
                : () => {
                    set({ items: current.items.filter((_, i) => i !== sheet.index) });
                    setSheet(null);
                  }
            }
          />
        ) : null}
      </FormSheet>
    </Screen>
  );
}

// --- paying -----------------------------------------------------------------------------------

/** The sheet that records a payment of one or more approved claims. */
export function PaySheet({
  claims,
  onClose,
  onPaid,
}: {
  claims: Claim[] | null;
  onClose: () => void;
  onPaid: () => void;
}) {
  return (
    <FormSheet
      visible={claims !== null}
      title={t("finPayTitle")}
      onClose={onClose}
      testID="pay-sheet"
    >
      {claims ? (
        <PayBody key={claims.map((c) => c.id).join()} claims={claims} onPaid={onPaid} />
      ) : null}
    </FormSheet>
  );
}

function PayBody({ claims, onPaid }: { claims: Claim[]; onPaid: () => void }) {
  const today = useOrgToday();
  const [method, setMethod] = useState<string>("bank");
  const [paidOn, setPaidOn] = useState(today);
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const errors = fieldErrors(failure);
  const total = claims.reduce((sum, c) => sum + num(c.due), 0);
  const currency = claims[0]?.currency ?? "";

  async function pay() {
    setBusy(true);
    setFailure(null);
    const result = await fcall<Payment>(
      financeReimbursementsPay({
        body: {
          claim_ids: claims.map((c) => c.id),
          paid_on: paidOn,
          method,
          reference: reference.trim(),
          note: note.trim(),
        } as never,
      }),
    );
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    onPaid();
  }

  return (
    <>
      <Txt variant="body" testID="pay-summary">
        {t("finPaySummary", { count: claims.length, amount: money(total.toFixed(2), currency) })}
      </Txt>
      <SegmentedControl
        segments={METHODS.map((m) => ({
          key: m,
          label: t(`finMethod.${m}` as never),
          testID: `pay-method-${m}`,
        }))}
        value={method}
        onChange={setMethod}
      />
      <DateField
        label={t("finPaidOn")}
        value={paidOn}
        onChange={setPaidOn}
        error={errors.paid_on}
        testID="pay-date"
      />
      <TextField
        label={t("finReference")}
        value={reference}
        maxLength={100}
        onChangeText={setReference}
        error={errors.reference}
        testID="pay-reference"
      />
      <TextField
        label={t("finPayNote")}
        value={note}
        maxLength={500}
        onChangeText={setNote}
        error={errors.note}
        testID="pay-note"
      />
      {failure && !failure.ok ? (
        <ErrorText testID="pay-error">{errorText(failure)}</ErrorText>
      ) : null}
      <Button label={t("finPayNow")} busy={busy} onPress={() => void pay()} testID="pay-confirm" />
    </>
  );
}

/** Approved claims waiting for payment (choose some and pay) and the payments made. */
export function Payable() {
  const [tab, setTab] = useState("due");
  const [text, setText] = useState("");
  const [chosen, setChosen] = useState<Record<string, Claim>>({});
  const [paying, setPaying] = useState<Claim[] | null>(null);
  const [message, setMessage] = useState("");
  const due = usePageFeed<Claim>(
    (page) => loadPayable(page, text.trim()),
    `due|${text.trim()}`,
    PAGE_SIZE,
    tab === "due",
  );
  const paid = usePageFeed<Payment>(
    (page) => loadPayments(page),
    "paid",
    PAGE_SIZE,
    tab === "paid",
  );
  const [opened, setOpened] = useState<Payment | null>(null);
  const picked = Object.values(chosen);
  const total = picked.reduce((sum, c) => sum + num(c.due), 0);

  return (
    <Screen
      testID="payable"
      refreshing={false}
      onRefresh={tab === "due" ? due.reload : paid.reload}
      overlay={
        <Snackbar message={message} onDismiss={() => setMessage("")} testID="payable-flash" />
      }
    >
      <SegmentedControl
        segments={[
          { key: "due", label: t("finToPay"), testID: "payable-tab-due" },
          { key: "paid", label: t("finPaidTab"), testID: "payable-tab-paid" },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === "due" ? (
        <>
          <SearchField
            value={text}
            onChangeText={setText}
            placeholder={t("finSearchClaims")}
            testID="payable-search"
          />
          <SectionCard padded={false}>
            <FeedList feed={due} empty={t("finNothingToPay")} testID="payable-list">
              {(rows) => (
                <ListGroup>
                  {rows.map((c) => (
                    <CheckRow
                      key={c.id}
                      label={`${c.title} · ${c.employee.full_name}`}
                      help={[
                        c.number,
                        money(c.due, c.currency),
                        c.over_budget ? t("finOverBudgetShort") : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                      checked={Boolean(chosen[c.id])}
                      onChange={(on) =>
                        setChosen((all) => {
                          const next = { ...all };
                          if (on) next[c.id] = c;
                          else delete next[c.id];
                          return next;
                        })
                      }
                      testID={`payable-${c.id}`}
                    />
                  ))}
                </ListGroup>
              )}
            </FeedList>
          </SectionCard>
          {picked.length > 0 ? (
            <Button
              label={t("finPaySelected", {
                count: picked.length,
                amount: money(total.toFixed(2), picked[0]?.currency ?? ""),
              })}
              onPress={() => setPaying(picked)}
              testID="payable-pay"
            />
          ) : (
            <Txt variant="secondary" tone="muted">
              {t("finPayHint")}
            </Txt>
          )}
        </>
      ) : (
        <SectionCard padded={false}>
          <FeedList feed={paid} empty={t("finNoPayments")} testID="payments">
            {(rows) => (
              <ListGroup>
                {rows.map((p) => (
                  <ListRow
                    key={p.id}
                    icon={ReceiptIcon}
                    title={`${money(p.total, p.currency)} · ${t(`finMethod.${p.method}` as never)}`}
                    subtitle={[longDay(p.paid_on), p.paid_by.name, p.reference]
                      .filter(Boolean)
                      .join(" · ")}
                    onPress={() => setOpened(p)}
                    testID={`payment-${p.id}`}
                  />
                ))}
              </ListGroup>
            )}
          </FeedList>
        </SectionCard>
      )}
      <PaySheet
        claims={paying}
        onClose={() => setPaying(null)}
        onPaid={() => {
          setPaying(null);
          setChosen({});
          setMessage(t("finPaid"));
          due.reload();
          paid.reload();
        }}
      />
      <FormSheet
        visible={opened !== null}
        title={t("finPaymentTitle")}
        onClose={() => setOpened(null)}
        testID="payment-sheet"
      >
        {opened ? (
          <ListGroup>
            {(opened.lines ?? []).map((l) => (
              <ListRow
                key={l.claim_id}
                title={`${l.number} · ${l.title}`}
                subtitle={`${money(l.amount, opened.currency)} · ${l.employee_name}`}
                chevron={false}
              />
            ))}
            {opened.note ? <ListRow title={t("finPayNote")} value={opened.note} /> : null}
          </ListGroup>
        ) : null}
        {opened ? (
          <PrintPdfButton
            id={opened.id}
            name={`payment-voucher-${opened.paid_on}.pdf`}
            load={() =>
              fcall<unknown>(
                financeReimbursementsPdf({
                  path: { payment_id: opened.id },
                  parseAs: "arrayBuffer",
                }),
              )
            }
            testID="payment-print"
          />
        ) : null}
      </FormSheet>
    </Screen>
  );
}

// --- one claim --------------------------------------------------------------------------------

export function ClaimDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSession();
  const access = financeAccess(me);
  const loaded = useLoad<Claim>(async () => {
    if (access.myClaims) {
      const own = await loadMyClaim(id);
      if (own.ok || !(access.teamClaims || access.pay)) return own;
    }
    return loadClaim(id);
  }, id);
  const c = loaded.data;
  const own = Boolean(c && me?.employee && c.employee.id === me.employee.id);
  const [confirm, setConfirm] = useState<"cancel" | "delete" | null>(null);
  const [paying, setPaying] = useState<Claim[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function run(what: "submit" | "cancel" | "delete" | "again") {
    setBusy(true);
    setError("");
    const path = { claim_id: id };
    const result =
      what === "submit"
        ? await fcall<Claim>(financeExpensesMySubmit({ path }))
        : what === "cancel"
          ? await fcall<Claim>(financeExpensesMyCancel({ path }))
          : what === "delete"
            ? await fcall<Claim>(financeExpensesMyDelete({ path }))
            : await fcall<Claim>(financeExpensesMyResubmit({ path, body: {} as never }));
    setBusy(false);
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    setConfirm(null);
    if (what === "delete") {
      router.back();
      return;
    }
    if (what === "again") {
      router.replace({ pathname: "/finance/expenses/edit", params: { id: result.data.id } });
      return;
    }
    setMessage(what === "submit" ? t("finSent") : t("finWithdrawn"));
    loaded.reload();
  }

  if (!c)
    return (
      <Screen testID="claim">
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
      testID="claim"
      overlay={<Snackbar message={message} onDismiss={() => setMessage("")} testID="claim-flash" />}
    >
      <PageHeader icon={ReceiptIcon} title={c.title} subtitle={c.number || t("finDraftNumber")}>
        <FinStatus status={c.status} />
      </PageHeader>
      {c.can_edit ? (
        <>
          <Button
            label={t("finSend")}
            busy={busy}
            onPress={() => void run("submit")}
            testID="claim-submit"
          />
          <Button
            label={t("edit")}
            kind="outlined"
            onPress={() =>
              router.push({ pathname: "/finance/expenses/edit", params: { id: c.id } })
            }
            testID="claim-edit"
          />
          <Button
            label={t("finDeleteDraft")}
            kind="danger"
            onPress={() => {
              setError("");
              setConfirm("delete");
            }}
            testID="claim-delete"
          />
        </>
      ) : null}
      {c.can_resubmit ? (
        <Button
          label={t("finApplyAgain")}
          busy={busy}
          onPress={() => void run("again")}
          testID="claim-again"
        />
      ) : null}
      {c.can_pay ? (
        <Button label={t("finPayThis")} onPress={() => setPaying([c])} testID="claim-pay" />
      ) : null}
      <PrintPdfButton
        id={c.id}
        name={`expense-claim-${c.number || "draft"}.pdf`}
        load={() =>
          own && access.myClaims
            ? fcall<unknown>(
                financeExpensesMyPdf({ path: { claim_id: c.id }, parseAs: "arrayBuffer" }),
              )
            : fcall<unknown>(
                financeExpensesPdf({ path: { claim_id: c.id }, parseAs: "arrayBuffer" }),
              )
        }
        testID="claim-print"
      />
      {c.can_cancel && c.status !== "draft" ? (
        <Button
          label={t("finWithdraw")}
          kind="danger"
          onPress={() => {
            setError("");
            setConfirm("cancel");
          }}
          testID="claim-cancel"
        />
      ) : null}
      {error && !confirm ? <ErrorText testID="claim-action-error">{error}</ErrorText> : null}
      {c.over_budget || (c.budget_warnings ?? []).length > 0 ? (
        <Notice tone="danger" icon={TriangleAlert} testID="claim-over-budget">
          {t("finOverBudget")}
        </Notice>
      ) : null}
      {(c.budget_warnings ?? []).map((w) => (
        <Notice
          key={`${w.budget_id}-${w.category_id}`}
          icon={TriangleAlert}
          testID="claim-budget-warning"
        >
          {t("finBudgetWarning", {
            budget: w.budget_name,
            category: w.category_name ?? t("finOverall"),
            over: money(w.over_by, c.currency),
          })}
        </Notice>
      ))}
      {(c.limit_warnings ?? []).map((w) => (
        <Notice
          key={`${w.kind}-${w.category_id}-${w.period}`}
          icon={TriangleAlert}
          testID="claim-limit-warning"
        >
          {t(w.kind === "daily" ? "finLimitDaily" : "finLimitMonthly", {
            category: w.category_name,
            period: w.kind === "daily" ? (longDay(w.period) ?? w.period) : w.period.slice(0, 7),
            total: money(w.total, c.currency),
            limit: money(w.limit, c.currency),
          })}
        </Notice>
      ))}
      <SectionCard title={t("finDetails")} padded={false}>
        <ListGroup>
          <ListRow title={t("finClaimant")} value={c.employee.full_name} />
          {c.department ? <ListRow title={t("department")} value={c.department.name} /> : null}
          <ListRow
            title={t("finTotal")}
            value={money(c.total, c.currency)}
            testID="claim-total-row"
          />
          {num(c.netted_amount) > 0 ? (
            <ListRow title={t("finCoveredByAdvance")} value={money(c.netted_amount, c.currency)} />
          ) : null}
          {c.status === "approved" ? (
            <ListRow title={t("finToPayNow")} value={money(c.due, c.currency)} />
          ) : null}
          {c.notes ? <ListRow title={t("finClaimNotes")} value={c.notes} /> : null}
          {c.submitted_at ? (
            <ListRow title={t("finSubmittedAt")} value={relativeTime(c.submitted_at)} />
          ) : null}
        </ListGroup>
      </SectionCard>
      <SectionCard title={t("finItems")} padded={false} testID="claim-detail-items">
        <ListGroup>
          {c.items.map((item) => (
            <View key={item.id}>
              <ListRow
                title={item.description}
                subtitle={[longDay(item.date), item.category.name, money(item.amount, c.currency)]
                  .filter(Boolean)
                  .join(" · ")}
                chevron={false}
                testID={`claim-item-row-${item.id}`}
              />
              {item.receipts.map((f) => (
                <AttachmentRow key={f.id} file={f} />
              ))}
            </View>
          ))}
        </ListGroup>
      </SectionCard>
      {c.payment ? (
        <SectionCard title={t("finPaymentTitle")} padded={false} testID="claim-payment">
          <ListGroup>
            <ListRow
              title={`${money(c.payment.total, c.payment.currency)} · ${t(`finMethod.${c.payment.method}` as never)}`}
              subtitle={[longDay(c.payment.paid_on), c.payment.paid_by.name, c.payment.reference]
                .filter(Boolean)
                .join(" · ")}
              chevron={false}
            />
          </ListGroup>
        </SectionCard>
      ) : null}
      {c.approval_request_id && own ? (
        <Button
          label={t("finSeeApproval")}
          kind="outlined"
          onPress={() =>
            router.push({ pathname: "/approval/[id]", params: { id: c.approval_request_id ?? "" } })
          }
          testID="claim-approval"
        />
      ) : null}
      <SectionCard title={t("finHistory")} padded={false}>
        <ListGroup>
          {(c.history ?? []).map((h) => (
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
        visible={confirm === "cancel"}
        title={t("finWithdraw")}
        body={t("finWithdrawBody")}
        confirmLabel={t("finWithdraw")}
        danger
        busy={busy}
        error={error}
        onConfirm={() => void run("cancel")}
        onCancel={() => setConfirm(null)}
        testID="claim-confirm-cancel"
      />
      <ConfirmDialog
        visible={confirm === "delete"}
        title={t("finDeleteDraft")}
        body={t("finDeleteBody")}
        confirmLabel={t("finDeleteDraft")}
        danger
        busy={busy}
        error={error}
        onConfirm={() => void run("delete")}
        onCancel={() => setConfirm(null)}
        testID="claim-confirm-delete"
      />
      <PaySheet
        claims={paying}
        onClose={() => setPaying(null)}
        onPaid={() => {
          setPaying(null);
          setMessage(t("finPaid"));
          loaded.reload();
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: space.sm, flexWrap: "wrap" },
  pad: { padding: space.lg, gap: space.md },
  itemError: { paddingHorizontal: space.lg, paddingBottom: space.sm },
});
