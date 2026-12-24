/** Payroll runs: the list, starting a month, and the review of one run (summary, pay lines with
 * their items, adjustments) with calculate, finalize, publish and discard behind confirmations. */
import {
  payrollRunLineGet,
  payrollRunsCalculate,
  payrollRunsCreate,
  payrollRunsDiscard,
  payrollRunsFinalize,
  payrollRunsPublish,
} from "@orgflow/api-client";
import { Calculator, CircleAlert, Lock, Plus, Send, Trash2 } from "lucide-react-native";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { errorText, useLoad } from "../admin/api";
import { useFeed } from "../admin/paging";
import { useSession } from "../SessionContext";
import { t } from "../strings";
import { space, useTheme } from "../theme";
import {
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorText,
  Fab,
  FilterChip,
  ListGroup,
  ListRow,
  Notice,
  Picker,
  Screen,
  SearchField,
  SectionCard,
  SegmentedControl,
  Skeleton,
  SkeletonRows,
  Snackbar,
  Txt,
} from "../ui";
import { payrollAccess } from "./access";
import { PAGE_SIZE, loadAdjustments, loadLines, loadRun, loadRuns, payCall } from "./api";
import { RunPaymentFiles } from "./PaymentFiles";
import {
  RunStatusPill,
  amountText,
  dayText,
  monthLabel,
  moneyText,
  plain,
  recentMonths,
  skipReason,
  warningText,
  type Line,
  type Run,
} from "./model";

// --- list ---------------------------------------------------------------------------------------

export function RunList() {
  const { me } = useSession();
  const access = payrollAccess(me);
  const feed = useFeed<Run, number>(async (cursor) => {
    const number = cursor ?? 1;
    const result = await loadRuns(number);
    if (!result.ok) return result;
    const next = number * PAGE_SIZE < result.data.count ? number + 1 : null;
    return { ok: true, data: { rows: result.data.results, next, count: result.data.count } };
  }, "runs");
  const [starting, setStarting] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const seen = useRef(false);
  const { reload } = feed;
  useFocusEffect(
    useCallback(() => {
      if (seen.current) reload();
      seen.current = true;
    }, [reload]),
  );

  const taken = new Set(feed.rows.map((r) => r.month));
  const months = recentMonths(new Date(), 12, me?.organization?.timezone).filter(
    (m) => !taken.has(m),
  );

  async function start(month: string) {
    setChoosing(false);
    setStarting(true);
    setError("");
    const [year, mon] = month.split("-").map(Number);
    const result = await payCall<Run>(
      payrollRunsCreate({ body: { year: year ?? 0, month: mon ?? 0 } }),
    );
    setStarting(false);
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    setMessage(t("payRunStarted"));
    router.push({ pathname: "/payroll/run/[id]", params: { id: result.data.id } });
  }

  return (
    <Screen
      testID="payroll-runs"
      overlay={
        <>
          {access.process ? (
            <Fab
              label={t("payStartRun")}
              icon={Plus}
              onPress={() => setChoosing(true)}
              testID="payroll-start-run"
            />
          ) : null}
          <Snackbar message={message} onDismiss={() => setMessage("")} />
        </>
      }
    >
      {error ? <ErrorText testID="payroll-runs-error">{error}</ErrorText> : null}
      <SectionCard padded={false}>
        {feed.loading ? (
          <SkeletonRows count={3} />
        ) : feed.failed ? (
          <View style={styles.pad}>
            <ErrorText>{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={feed.reload} />
          </View>
        ) : feed.rows.length === 0 ? (
          <EmptyState icon={Calculator} title={t("payNoRuns")} testID="payroll-runs-empty" />
        ) : (
          <>
            <ListGroup>
              {feed.rows.map((run) => (
                <ListRow
                  key={run.id}
                  icon={Calculator}
                  title={monthLabel(run.month)}
                  subtitle={`${
                    run.employee_count === 1
                      ? t("payRunEmployeesOne")
                      : t("payRunEmployees", { count: run.employee_count })
                  } · ${t("payRunNet", { amount: moneyText(run.totals.net, run.currency) })}`}
                  trailing={<RunStatusPill status={run.status} stale={run.stale} />}
                  onPress={() =>
                    router.push({ pathname: "/payroll/run/[id]", params: { id: run.id } })
                  }
                  testID={`payroll-run-${run.month}`}
                />
              ))}
            </ListGroup>
            {feed.hasMore ? (
              <View style={styles.pad}>
                <Button
                  label={t("loadMore")}
                  kind="outlined"
                  busy={feed.loadingMore}
                  onPress={feed.more}
                />
              </View>
            ) : null}
          </>
        )}
      </SectionCard>
      {starting ? <Skeleton height={24} /> : null}
      <Picker
        visible={choosing}
        title={t("payStartRunTitle")}
        options={months.map((m) => ({ key: m, label: monthLabel(m) }))}
        selected={null}
        onSelect={(key) => {
          if (key) void start(key);
          else setChoosing(false);
        }}
        onClose={() => setChoosing(false)}
        testID="payroll-month-picker"
      />
    </Screen>
  );
}

// --- one run ------------------------------------------------------------------------------------

type Confirming = "finalize" | "own" | "publish" | "discard" | null;

export function RunDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const runId = String(id);
  const { me } = useSession();
  const access = payrollAccess(me);
  const loaded = useLoad(() => loadRun(runId), runId);
  const [segment, setSegment] = useState("summary");
  const [confirming, setConfirming] = useState<Confirming>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dialogError, setDialogError] = useState("");
  const [message, setMessage] = useState("");
  const run = loaded.data;
  const { reload } = loaded;

  // A run that calculates in the background is checked again until it is done.
  const calculating = run?.status === "calculating";
  useEffect(() => {
    if (!calculating) return undefined;
    const timer = setInterval(reload, 3000);
    return () => clearInterval(timer);
  }, [calculating, reload]);

  async function act<T>(
    request: Promise<unknown>,
    done: string,
    after?: (data: T) => void,
  ): Promise<boolean> {
    setBusy(true);
    setError("");
    setDialogError("");
    const result = await payCall<T>(request);
    setBusy(false);
    if (!result.ok) {
      if (result.code === "SELF_PAYROLL") {
        setConfirming("own");
        return false;
      }
      const text = errorText(result);
      if (confirming) setDialogError(text);
      else setError(text);
      return false;
    }
    setConfirming(null);
    setMessage(done);
    after?.(result.data);
    reload();
    return true;
  }

  const calculate = () =>
    void act<Run>(payrollRunsCalculate({ path: { run_id: runId } }), t("payCalculated"));
  const finalize = (own: boolean) =>
    void act<Run>(
      payrollRunsFinalize({
        path: { run_id: runId },
        body: own ? { confirm_own_line: true } : {},
      }),
      t("payFinalizedDone"),
    );
  const publish = () =>
    void act<Run>(payrollRunsPublish({ path: { run_id: runId } }), t("payPublishQueued"));
  const discard = () =>
    void act<unknown>(payrollRunsDiscard({ path: { run_id: runId } }), t("payDiscarded"), () =>
      router.back(),
    );

  return (
    <Screen
      testID="payroll-run"
      overlay={<Snackbar message={message} onDismiss={() => setMessage("")} />}
      header={
        run ? (
          <View style={styles.segment}>
            <SegmentedControl
              segments={[
                { key: "summary", label: t("payRunSummary"), testID: "run-tab-summary" },
                { key: "lines", label: t("payRunLines"), testID: "run-tab-lines" },
                {
                  key: "adjustments",
                  label: t("payRunAdjustments"),
                  testID: "run-tab-adjustments",
                },
              ]}
              value={segment}
              onChange={setSegment}
            />
          </View>
        ) : undefined
      }
    >
      {!run ? (
        loaded.failed ? (
          <View style={styles.pad}>
            <ErrorText>{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={loaded.reload} />
          </View>
        ) : (
          <Skeleton height={200} />
        )
      ) : segment === "lines" ? (
        <RunLines runId={runId} currency={run.currency} />
      ) : segment === "adjustments" ? (
        <RunAdjustments runId={runId} currency={run.currency} />
      ) : (
        <>
          <SectionCard>
            <View style={styles.titleRow}>
              <Txt variant="sectionTitle" style={styles.flex} testID="run-month">
                {monthLabel(run.month)}
              </Txt>
              <RunStatusPill status={run.status} stale={run.stale} />
            </View>
            <Txt variant="display" testID="run-net">
              {moneyText(run.totals.net, run.currency)}
            </Txt>
            <Txt variant="secondary" tone="secondary">
              {t("payNet")}
              {" · "}
              {run.employee_count === 1
                ? t("payRunEmployeesOne")
                : t("payRunEmployees", { count: run.employee_count })}
            </Txt>
          </SectionCard>
          <SectionCard padded={false}>
            <ListGroup>
              <ListRow
                title={t("payGross")}
                value={amountText(run.totals.gross)}
                testID="run-gross"
              />
              <ListRow
                title={t("payDeductions")}
                value={amountText(run.totals.deductions)}
                testID="run-deductions"
              />
              {run.calculated_at ? (
                <ListRow title={t("payRunCalculatedAt", { date: dayText(run.calculated_at) })} />
              ) : (
                <ListRow title={t("payRunNotCalculated")} />
              )}
              {run.finalized_at ? (
                <ListRow
                  icon={Lock}
                  title={t("payRunFinalizedAt", { date: dayText(run.finalized_at) })}
                />
              ) : null}
              {run.status === "finalized" ? (
                <ListRow
                  title={t("payRunPayslips", {
                    published: run.payslips.published,
                    total: run.payslips.total,
                  })}
                  subtitle={
                    run.payslips.pending > 0
                      ? t("payRunPayslipsPending", { count: run.payslips.pending })
                      : undefined
                  }
                  testID="run-payslips"
                />
              ) : null}
            </ListGroup>
          </SectionCard>
          {run.status === "finalized" && access.paymentFiles ? (
            <RunPaymentFiles runId={runId} />
          ) : null}
          {run.status === "calculating" ? (
            <Notice tone="info" testID="run-calculating">
              {t("payRunCalculating")}
            </Notice>
          ) : null}
          {run.calculation_error ? (
            <Notice tone="danger" testID="run-calc-error">
              {t("payRunCalcFailed", { reason: run.calculation_error })}
            </Notice>
          ) : null}
          {run.stale && run.status === "calculated" ? (
            <Notice tone="info" testID="run-stale">
              {t("payRunStaleNote")}
            </Notice>
          ) : null}
          {run.warnings.length > 0 ? (
            <SectionCard title={t("payRunWarnings")} padded={false}>
              <ListGroup>
                {run.warnings.map((w) => (
                  <ListRow key={w} icon={CircleAlert} title={warningText(w)} />
                ))}
              </ListGroup>
            </SectionCard>
          ) : null}
          {run.skipped.length > 0 ? (
            <SectionCard title={t("payRunSkipped")} padded={false}>
              <ListGroup>
                {run.skipped.map((s) => (
                  <ListRow
                    key={s.employee_id ?? s.code}
                    title={t("payRunSkippedRow", {
                      code: s.code ?? "",
                      reason: skipReason(s.reason),
                    })}
                  />
                ))}
              </ListGroup>
            </SectionCard>
          ) : null}
          {error ? <ErrorText testID="run-error">{error}</ErrorText> : null}
          {access.process && run.can.calculate ? (
            <Button
              label={run.status === "draft" ? t("payCalculate") : t("payRecalculate")}
              icon={Calculator}
              kind={run.can.finalize ? "tonal" : "filled"}
              busy={busy && !confirming}
              onPress={calculate}
              testID="run-calculate"
            />
          ) : null}
          {access.finalize && run.can.finalize ? (
            <Button
              label={t("payFinalize")}
              icon={Lock}
              onPress={() => {
                setDialogError("");
                setConfirming("finalize");
              }}
              testID="run-finalize"
            />
          ) : null}
          {access.finalize && run.can.publish ? (
            <Button
              label={t("payPublish")}
              icon={Send}
              kind={run.payslips.pending > 0 || run.payslips.total === 0 ? "filled" : "tonal"}
              onPress={() => {
                setDialogError("");
                setConfirming("publish");
              }}
              testID="run-publish"
            />
          ) : null}
          {access.process && run.can.discard ? (
            <Button
              label={t("payDiscard")}
              icon={Trash2}
              kind="danger"
              onPress={() => {
                setDialogError("");
                setConfirming("discard");
              }}
              testID="run-discard"
            />
          ) : null}
          <ConfirmDialog
            visible={confirming === "finalize"}
            title={t("payFinalizeTitle", { month: monthLabel(run.month) })}
            body={t("payFinalizeBody", {
              count: run.employee_count,
              net: moneyText(run.totals.net, run.currency),
            })}
            confirmLabel={t("payFinalize")}
            busy={busy}
            error={dialogError}
            onConfirm={() => finalize(false)}
            onCancel={() => setConfirming(null)}
            testID="run-finalize-confirm"
          />
          <ConfirmDialog
            visible={confirming === "own"}
            title={t("payFinalizeOwnTitle")}
            body={t("payFinalizeOwnBody")}
            confirmLabel={t("payFinalizeOwnConfirm")}
            busy={busy}
            error={dialogError}
            onConfirm={() => finalize(true)}
            onCancel={() => setConfirming(null)}
            testID="run-own-confirm"
          />
          <ConfirmDialog
            visible={confirming === "publish"}
            title={t("payPublishTitle", { month: monthLabel(run.month) })}
            body={t("payPublishBody")}
            confirmLabel={t("payPublish")}
            busy={busy}
            error={dialogError}
            onConfirm={publish}
            onCancel={() => setConfirming(null)}
            testID="run-publish-confirm"
          />
          <ConfirmDialog
            visible={confirming === "discard"}
            title={t("payDiscardTitle", { month: monthLabel(run.month) })}
            body={t("payDiscardBody")}
            confirmLabel={t("payDiscard")}
            danger
            busy={busy}
            error={dialogError}
            onConfirm={discard}
            onCancel={() => setConfirming(null)}
            testID="run-discard-confirm"
          />
        </>
      )}
    </Screen>
  );
}

// --- lines and adjustments ----------------------------------------------------------------------

function RunLines({ runId, currency }: { runId: string; currency: string }) {
  const theme = useTheme();
  const [text, setText] = useState("");
  const [onlyWarnings, setOnlyWarnings] = useState(false);
  const feed = useFeed<Line, number>(async (cursor) => {
    const number = cursor ?? 1;
    const result = await loadLines(runId, number, { q: text.trim(), warnings: onlyWarnings });
    if (!result.ok) return result;
    const next = number * PAGE_SIZE < result.data.count ? number + 1 : null;
    return { ok: true, data: { rows: result.data.results, next, count: result.data.count } };
  }, `${runId}|${text.trim()}|${onlyWarnings}`);
  return (
    <>
      <SearchField
        value={text}
        onChangeText={setText}
        placeholder={t("payLinesSearch")}
        testID="run-lines-search"
      />
      <View style={styles.chips}>
        <FilterChip
          label={t("payLinesOnlyWarnings")}
          value={onlyWarnings ? t("payLinesOnlyWarnings") : null}
          onPress={() => setOnlyWarnings((v) => !v)}
        />
      </View>
      <SectionCard padded={false}>
        {feed.loading ? (
          <SkeletonRows count={4} />
        ) : feed.failed ? (
          <View style={styles.pad}>
            <ErrorText>{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={feed.reload} />
          </View>
        ) : feed.rows.length === 0 ? (
          <EmptyState icon={Calculator} title={t("payNoLines")} testID="run-lines-empty" />
        ) : (
          <>
            <ListGroup>
              {feed.rows.map((line) => (
                <ListRow
                  key={line.id}
                  title={line.employee.full_name}
                  subtitle={[line.employee.employee_code, line.employee.job_title]
                    .filter(Boolean)
                    .join(" · ")}
                  trailing={
                    <View style={styles.right}>
                      <Txt variant="body" style={styles.amount}>
                        {moneyText(line.net, currency)}
                      </Txt>
                      {line.warnings.length > 0 ? (
                        <CircleAlert size={16} strokeWidth={1.75} color={theme.warning} />
                      ) : null}
                    </View>
                  }
                  onPress={() =>
                    router.push({
                      pathname: "/payroll/line",
                      params: { run: runId, line: line.id },
                    })
                  }
                  testID={`run-line-${line.employee.employee_code}`}
                />
              ))}
            </ListGroup>
            {feed.hasMore ? (
              <View style={styles.pad}>
                <Button
                  label={t("loadMore")}
                  kind="outlined"
                  busy={feed.loadingMore}
                  onPress={feed.more}
                />
              </View>
            ) : null}
          </>
        )}
      </SectionCard>
    </>
  );
}

function RunAdjustments({ runId, currency }: { runId: string; currency: string }) {
  const loaded = useLoad(() => loadAdjustments(runId), runId);
  return (
    <SectionCard padded={false}>
      {!loaded.data ? (
        loaded.failed ? (
          <View style={styles.pad}>
            <ErrorText>{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={loaded.reload} />
          </View>
        ) : (
          <SkeletonRows count={2} />
        )
      ) : loaded.data.length === 0 ? (
        <EmptyState
          icon={Calculator}
          title={t("payNoAdjustments")}
          testID="run-adjustments-empty"
        />
      ) : (
        <ListGroup>
          {loaded.data.map((a) => (
            <ListRow
              key={a.id}
              title={t("payAdjustmentRow", {
                label: a.label,
                kind: a.kind === "earning" ? t("payKindEarning") : t("payKindDeduction"),
              })}
              subtitle={[
                a.employee.full_name,
                a.note,
                a.corrects_run_id ? t("payAdjustmentCorrects") : "",
              ]
                .filter(Boolean)
                .join(" · ")}
              trailing={
                <Txt variant="body" style={styles.amount}>
                  {moneyText(a.amount, currency)}
                </Txt>
              }
              testID={`run-adjustment-${a.id}`}
            />
          ))}
        </ListGroup>
      )}
    </SectionCard>
  );
}

/** One pay line: the items that make up the net, the days and where the inputs came from. */
export function LineDetail() {
  const { run, line } = useLocalSearchParams<{ run: string; line: string }>();
  const loaded = useLoad(
    () =>
      payCall<Line>(payrollRunLineGet({ path: { run_id: String(run), line_id: String(line) } })),
    `${run}|${line}`,
  );
  const runInfo = useLoad(() => loadRun(String(run)), String(run));
  const currency = runInfo.data?.currency ?? "";
  const l = loaded.data;
  return (
    <Screen testID="payroll-line">
      {!l ? (
        loaded.failed ? (
          <View style={styles.pad}>
            <ErrorText>{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={loaded.reload} />
          </View>
        ) : (
          <Skeleton height={200} />
        )
      ) : (
        <>
          <SectionCard>
            <Txt variant="sectionTitle">{l.employee.full_name}</Txt>
            <Txt variant="secondary" tone="secondary">
              {[l.employee.employee_code, l.employee.job_title].filter(Boolean).join(" · ")}
            </Txt>
            <Txt variant="display" testID="line-net">
              {moneyText(l.net, currency)}
            </Txt>
            <Txt variant="secondary" tone="secondary">
              {t("payNet")}
            </Txt>
          </SectionCard>
          {l.warnings.length > 0 ? (
            <SectionCard title={t("payLineWarnings")} padded={false}>
              <ListGroup>
                {l.warnings.map((w) => (
                  <ListRow key={w} icon={CircleAlert} title={warningText(w)} />
                ))}
              </ListGroup>
            </SectionCard>
          ) : null}
          <SectionCard title={t("payEarnings")} padded={false}>
            <ListGroup>
              {l.items
                .filter((i) => i.kind === "earning")
                .map((i) => (
                  <ListRow
                    key={`e-${i.code}`}
                    title={i.name}
                    subtitle={i.basis || undefined}
                    value={undefined}
                    trailing={
                      <Txt variant="body" style={styles.amount}>
                        {amountText(i.amount)}
                      </Txt>
                    }
                    testID={`line-item-${i.code}`}
                  />
                ))}
              <ListRow title={t("payGross")} value={amountText(l.gross)} />
            </ListGroup>
          </SectionCard>
          <SectionCard title={t("payDeductions")} padded={false}>
            <ListGroup>
              {l.items
                .filter((i) => i.kind === "deduction")
                .map((i) => (
                  <ListRow
                    key={`d-${i.code}`}
                    title={i.name}
                    subtitle={i.basis || undefined}
                    trailing={
                      <Txt variant="body" style={styles.amount}>
                        {amountText(i.amount)}
                      </Txt>
                    }
                    testID={`line-item-${i.code}`}
                  />
                ))}
              <ListRow title={t("payDeductions")} value={amountText(l.deductions)} />
            </ListGroup>
          </SectionCard>
          <SectionCard title={t("payDaysSummary")} padded={false}>
            <ListGroup>
              <ListRow title={t("payDayWorking")} value={plain(l.days.working)} />
              <ListRow title={t("payDayPayable")} value={plain(l.days.payable)} />
              <ListRow title={t("payDayUnpaid")} value={plain(l.days.unpaid)} />
              <ListRow title={t("payDayAbsent")} value={plain(l.days.absent)} />
              <ListRow title={t("payLineOvertime")} value={plain(l.overtime_hours)} />
            </ListGroup>
          </SectionCard>
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  pad: { padding: space.lg, gap: space.md },
  flex: { flex: 1 },
  segment: { paddingHorizontal: space.lg, paddingTop: space.md },
  titleRow: { flexDirection: "row", alignItems: "center", gap: space.md },
  chips: { flexDirection: "row", gap: space.sm },
  right: { flexDirection: "row", alignItems: "center", gap: space.sm },
  amount: { fontVariant: ["tabular-nums"] },
});
