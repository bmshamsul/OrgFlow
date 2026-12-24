import { useQueryPage, useQuerySearch, useQueryState } from "../queryState";
import {
  financeExpensesList,
  financeReimbursementsList,
  financeReimbursementsPayable,
} from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { Banknote, Receipt } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";

import { call } from "../api";
import { PrintButton } from "../components/PrintPdf";
import { PayClaimsDialog } from "../components/FinanceBits";
import { useToast } from "../components/Toast";
import { Tabs } from "../components/Tabs";
import {
  Button,
  Checkbox,
  EmptyState,
  ErrorBanner,
  FilterSelect,
  Loading,
  Page,
  Pager,
  SearchField,
  SectionCard,
  TableWrap,
} from "../components/ui";
import { useBranches, useDepartments } from "../data";
import { formatDate } from "../format";
import {
  CLAIM_STATUSES,
  as,
  useFinanceOn,
  useMoney,
  type Claim,
  type Page as PageOf,
  type PaymentSummary,
} from "../financeData";
import { can } from "../permissions";
import { useSession } from "../session";
import { t, type MessageKey } from "../strings";
import { ClaimTable } from "./Expenses";
import { NotFound } from "./Status";

const PAGE_SIZE = 20;

/** Claims of the people the viewer may see. */
export function TeamExpenses() {
  const on = useFinanceOn("expenses");
  const { me } = useSession();
  const [status, setStatus] = useQueryState("status", "");
  const [department, setDepartment] = useQueryState("department", "");
  const [branch, setBranch] = useQueryState("branch", "");
  const [over, setOver] = useState(false);
  const [search, setSearch] = useQuerySearch("q");
  const [page, setPage] = useQueryPage();
  const allowed = on && can(me, "finance.expense.view");
  const departments = useDepartments(false, allowed);
  const branches = useBranches(false, allowed);
  const list = useQuery({
    enabled: allowed,
    queryKey: ["finance", "expenses", "team", { status, department, branch, over, search, page }],
    queryFn: () =>
      call(
        financeExpensesList({
          query: {
            page,
            page_size: PAGE_SIZE,
            status: status || undefined,
            department: department || undefined,
            branch: branch || undefined,
            over_budget: over || undefined,
            q: search.trim() || undefined,
          },
        }),
      ).then((r) => as<PageOf<Claim>>(r)),
    retry: false,
  });
  if (!allowed) return <NotFound />;
  const rows = list.data?.results ?? [];
  const reset = () => setPage(1);
  return (
    <Page title={t("finTeam")} description={t("finTeamDescription")}>
      <SectionCard flush>
        <div className="toolbar">
          <SearchField
            label={t("finSearchClaims")}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              reset();
            }}
          />
          <FilterSelect
            label={t("finFilterStatus")}
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              reset();
            }}
            options={[
              { value: "", label: t("finAllStatuses") },
              ...CLAIM_STATUSES.filter((s) => s !== "draft").map((s) => ({
                value: s,
                label: t(`finStatus.${s}` as MessageKey),
              })),
            ]}
          />
          <FilterSelect
            label={t("department")}
            value={department}
            onChange={(e) => {
              setDepartment(e.target.value);
              reset();
            }}
            options={[
              { value: "", label: t("finAllDepartmentsOption") },
              ...(departments.data ?? []).map((d) => ({ value: d.id, label: d.name })),
            ]}
          />
          <FilterSelect
            label={t("branch")}
            value={branch}
            onChange={(e) => {
              setBranch(e.target.value);
              reset();
            }}
            options={[
              { value: "", label: t("all") },
              ...(branches.data ?? []).map((b) => ({ value: b.id, label: b.name })),
            ]}
          />
          <Checkbox
            label={t("finOnlyOver")}
            checked={over}
            onChange={(e) => {
              setOver(e.target.checked);
              reset();
            }}
          />
        </div>
        <ErrorBanner error={list.error} />
        {list.isPending ? (
          <Loading />
        ) : rows.length === 0 ? (
          <EmptyState icon={Receipt} title={t("finTeamNone")} body={t("finTeamNoneBody")} />
        ) : (
          <>
            <ClaimTable rows={rows} label={t("finTeam")} showEmployee />
            <Pager
              page={page}
              pageSize={PAGE_SIZE}
              count={list.data?.count ?? 0}
              onPage={setPage}
            />
          </>
        )}
      </SectionCard>
    </Page>
  );
}

function daysSince(value: string | null): number {
  if (!value) return 0;
  return Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 86_400_000));
}

function PayableTab() {
  const money = useMoney();
  const toast = useToast();
  const [page, setPage] = useQueryPage("pay.");
  const [chosen, setChosen] = useState<Record<string, Claim>>({});
  const [paying, setPaying] = useState(false);
  const list = useQuery({
    queryKey: ["finance", "payable", { page }],
    queryFn: () =>
      call(financeReimbursementsPayable({ query: { page, page_size: PAGE_SIZE } })).then((r) =>
        as<PageOf<Claim>>(r),
      ),
    retry: false,
  });
  const rows = list.data?.results ?? [];
  const payable = rows.filter((c) => c.can_pay);
  const picked = Object.values(chosen);
  const toggle = (claim: Claim, on: boolean) => {
    const next = { ...chosen };
    if (on) next[claim.id] = claim;
    else delete next[claim.id];
    setChosen(next);
  };
  const allOn = payable.length > 0 && payable.every((c) => chosen[c.id]);
  return (
    <>
      <div className="toolbar">
        <Button
          kind="primary"
          icon={Banknote}
          disabled={picked.length === 0}
          onClick={() => setPaying(true)}
        >
          {t("finPaySelected", { count: picked.length })}
        </Button>
      </div>
      <ErrorBanner error={list.error} />
      {list.isPending ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState icon={Banknote} title={t("finPayableNone")} body={t("finPayableNoneBody")} />
      ) : (
        <>
          <TableWrap label={t("finPayableTab")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col" className="fin-check">
                    <input
                      type="checkbox"
                      aria-label={t("finSelectAll")}
                      checked={allOn}
                      disabled={payable.length === 0}
                      onChange={(e) => {
                        const next = { ...chosen };
                        for (const c of payable) {
                          if (e.target.checked) next[c.id] = c;
                          else delete next[c.id];
                        }
                        setChosen(next);
                      }}
                    />
                  </th>
                  <th scope="col">{t("finNumber")}</th>
                  <th scope="col">{t("finEmployee")}</th>
                  <th scope="col">{t("finTitle")}</th>
                  <th scope="col" className="cell-num">
                    {t("finDue")}
                  </th>
                  <th scope="col">{t("finDaysWaiting")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.id}>
                    <td className="fin-check">
                      <input
                        type="checkbox"
                        aria-label={t("finSelectClaim", { number: c.number })}
                        checked={Boolean(chosen[c.id])}
                        disabled={!c.can_pay}
                        onChange={(e) => toggle(c, e.target.checked)}
                      />
                    </td>
                    <td>{c.number}</td>
                    <td>
                      {c.employee.full_name}
                      {c.department ? <span className="fin-sub">{c.department.name}</span> : null}
                    </td>
                    <th scope="row">
                      <Link to={`/finance/expenses/${c.id}`}>{c.title}</Link>
                    </th>
                    <td className="cell-num">{money(c.due, c.currency)}</td>
                    <td>{t("finDaysWaitingValue", { count: daysSince(c.approved_at) })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
          <Pager page={page} pageSize={PAGE_SIZE} count={list.data?.count ?? 0} onPage={setPage} />
        </>
      )}
      <PayClaimsDialog
        claims={picked}
        open={paying}
        onClose={() => setPaying(false)}
        onPaid={() => {
          setPaying(false);
          setChosen({});
          toast(t("finPaid"));
        }}
      />
    </>
  );
}

function PaidTab() {
  const money = useMoney();
  const [page, setPage] = useQueryPage("paid.");
  const list = useQuery({
    queryKey: ["finance", "payments", { page }],
    queryFn: () =>
      call(financeReimbursementsList({ query: { page, page_size: PAGE_SIZE } })).then((r) =>
        as<PageOf<PaymentSummary>>(r),
      ),
    retry: false,
  });
  const rows = list.data?.results ?? [];
  if (list.isPending) return <Loading />;
  return (
    <>
      <ErrorBanner error={list.error} />
      {rows.length === 0 ? (
        <EmptyState icon={Banknote} title={t("finPaidNone")} />
      ) : (
        <>
          <TableWrap label={t("finPaidTab")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">{t("finPaidOn")}</th>
                  <th scope="col">{t("finRowClaims")}</th>
                  <th scope="col">{t("finMethod")}</th>
                  <th scope="col">{t("finReference")}</th>
                  <th scope="col">{t("finPaidBy")}</th>
                  <th scope="col" className="cell-num">
                    {t("finTotal")}
                  </th>
                  <th scope="col">
                    <span className="sr-only">{t("printPdf")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id}>
                    <th scope="row">{formatDate(p.paid_on)}</th>
                    <td>
                      {(p.lines ?? []).map((line, index) => (
                        <span key={line.claim_id}>
                          {index > 0 ? ", " : ""}
                          <Link to={`/finance/expenses/${line.claim_id}`}>{line.number}</Link>
                          <span className="fin-sub">{line.employee_name}</span>
                        </span>
                      ))}
                      {p.partial ? <span className="fin-sub">{t("finPartialPayment")}</span> : null}
                    </td>
                    <td>{t(`finMethod.${p.method}` as MessageKey)}</td>
                    <td>{p.reference}</td>
                    <td>{p.paid_by.name}</td>
                    <td className="cell-num">{money(p.total, p.currency)}</td>
                    <td>
                      <PrintButton
                        path={`/api/v1/finance/reimbursements/${p.id}/pdf`}
                        name={`payment-voucher-${p.paid_on}.pdf`}
                        describe={formatDate(p.paid_on)}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
          <Pager page={page} pageSize={PAGE_SIZE} count={list.data?.count ?? 0} onPage={setPage} />
        </>
      )}
    </>
  );
}

/** Approved claims waiting for payment, and what was paid (``finance.reimbursement.manage``). */
export function Payments() {
  const on = useFinanceOn("reimbursements");
  const { me } = useSession();
  const [tab, setTab] = useState("payable");
  if (!on || !can(me, "finance.reimbursement.manage")) return <NotFound />;
  return (
    <Page title={t("finPayments")} description={t("finPaymentsDescription")}>
      <SectionCard flush>
        <Tabs
          label={t("finPayments")}
          active={tab}
          onChange={setTab}
          tabs={[
            { key: "payable", label: t("finPayableTab"), panel: <PayableTab /> },
            { key: "paid", label: t("finPaidTab"), panel: <PaidTab /> },
          ]}
        />
      </SectionCard>
    </Page>
  );
}
