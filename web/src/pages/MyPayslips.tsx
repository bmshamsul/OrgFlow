import { useQueryPage } from "../queryState";
import { payrollMyPayslips, payrollPayslipGet } from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { Download, ReceiptText } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router";

import { call } from "../api";
import { downloadFrom } from "../components/LeaveBits";
import { InfoLines, PfBalanceCard } from "../components/PayStatutory";
import { useSession } from "../session";
import {
  Button,
  EmptyState,
  ErrorBanner,
  Loading,
  Page,
  Pager,
  SectionCard,
  TableWrap,
} from "../components/ui";
import { formatDateTime } from "../format";
import {
  as,
  formatMoney,
  formatQuantity,
  kindLabel,
  monthName,
  usePayrollOn,
  type PayslipRow,
} from "../payrollData";
import { t } from "../strings";
import { NotFound } from "./Status";

const PAGE_SIZE = 12;

function DownloadButton({ slip }: { slip: PayslipRow }) {
  const [failed, setFailed] = useState(false);
  return (
    <>
      <Button
        icon={Download}
        aria-label={t("payDownloadFor", { month: monthName(slip.month) })}
        onClick={() => {
          setFailed(false);
          downloadFrom(
            `/api/v1/payroll/payslips/${slip.id}/download`,
            `payslip-${slip.month}.pdf`,
          ).catch(() => setFailed(true));
        }}
      >
        {t("payDownload")}
      </Button>
      {failed ? <ErrorBanner error={new Error("download")} /> : null}
    </>
  );
}

/** Everyone's own published payslips: no payroll permission is needed to read them. */
export function MyPayslips() {
  const on = usePayrollOn("payslips");
  const runsOn = usePayrollOn("runs");
  const { me } = useSession();
  const [page, setPage] = useQueryPage();
  const slips = useQuery({
    enabled: on,
    queryKey: ["payroll", "my-payslips", page],
    queryFn: () =>
      call(payrollMyPayslips({ query: { page, page_size: PAGE_SIZE } })).then((r) =>
        as<{ count: number; results: PayslipRow[] }>(r),
      ),
    retry: false,
  });
  if (!on) return <NotFound />;
  const rows = slips.data?.results ?? [];
  return (
    <Page title={t("payMyPayslips")} description={t("payMyPayslipsDescription")}>
      <SectionCard flush>
        <ErrorBanner error={slips.error} />
        {slips.isPending ? (
          <Loading />
        ) : rows.length === 0 ? (
          <EmptyState icon={ReceiptText} title={t("payNoPayslips")} body={t("payNoPayslipsBody")} />
        ) : (
          <>
            <TableWrap label={t("payMyPayslips")}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">{t("payMonth")}</th>
                    <th scope="col" className="cell-num">
                      {t("payGross")}
                    </th>
                    <th scope="col" className="cell-num">
                      {t("payDeductions")}
                    </th>
                    <th scope="col" className="cell-num">
                      {t("payNet")}
                    </th>
                    <th scope="col">{t("payPublishedOn")}</th>
                    <th scope="col">
                      <span className="sr-only">{t("actions")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((slip) => (
                    <tr key={slip.id}>
                      <td>
                        <Link to={`/payroll/payslips/${slip.id}`}>{monthName(slip.month)}</Link>
                      </td>
                      <td className="cell-num">{formatMoney(slip.gross, slip.currency)}</td>
                      <td className="cell-num">{formatMoney(slip.deductions, slip.currency)}</td>
                      <td className="cell-num">{formatMoney(slip.net, slip.currency)}</td>
                      <td>{formatDateTime(slip.published_at)}</td>
                      <td className="cell-end">
                        <DownloadButton slip={slip} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
            <Pager
              page={page}
              pageSize={PAGE_SIZE}
              count={slips.data?.count ?? 0}
              onPage={setPage}
            />
          </>
        )}
      </SectionCard>
      {runsOn && me?.employee?.id ? <PfBalanceCard employeeId={me.employee.id} /> : null}
    </Page>
  );
}

/** One payslip: the breakdown on screen and the PDF to keep. The notification links here. */
export function PayslipPage() {
  const { id = "" } = useParams();
  const on = usePayrollOn("payslips");
  const slip = useQuery({
    enabled: on,
    queryKey: ["payroll", "payslip", id],
    queryFn: () =>
      call(payrollPayslipGet({ path: { payslip_id: id } })).then((r) => as<PayslipRow>(r)),
    retry: false,
  });
  if (!on) return <NotFound />;
  const back = { to: "/payroll/payslips", label: t("payMyPayslips") };
  if (slip.isPending)
    return (
      <Page title={t("payPayslip")} back={back}>
        <Loading />
      </Page>
    );
  const data = slip.data;
  if (slip.error || !data)
    return (
      <Page title={t("payPayslip")} back={back}>
        <ErrorBanner error={slip.error} />
      </Page>
    );
  return (
    <Page
      title={t("payPayslipOf", { month: monthName(data.month) })}
      description={`${data.employee.full_name} · ${data.employee.employee_code}`}
      back={back}
      actions={<DownloadButton slip={data} />}
    >
      <SectionCard flush>
        <TableWrap label={t("payItems")}>
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">{t("payItem")}</th>
                <th scope="col">{t("payKind")}</th>
                <th scope="col">{t("payHow")}</th>
                <th scope="col" className="cell-num">
                  {t("payAmount")}
                </th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item, index) => (
                <tr key={`${item.code}-${index}`}>
                  <td>{item.name}</td>
                  <td>{kindLabel(item.kind)}</td>
                  <td className="muted">{item.basis}</td>
                  <td className="cell-num">{formatMoney(item.amount, data.currency)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row" colSpan={3}>
                  {t("payGross")}
                </th>
                <td className="cell-num">{formatMoney(data.gross, data.currency)}</td>
              </tr>
              <tr>
                <th scope="row" colSpan={3}>
                  {t("payDeductions")}
                </th>
                <td className="cell-num">{formatMoney(data.deductions, data.currency)}</td>
              </tr>
              <tr>
                <th scope="row" colSpan={3}>
                  {t("payNet")}
                </th>
                <td className="cell-num">
                  <strong>{formatMoney(data.net, data.currency)}</strong>
                </td>
              </tr>
            </tfoot>
          </table>
        </TableWrap>
      </SectionCard>
      <InfoLines info={data.info} currency={data.currency} />
      <p className="pay-hint">
        {t("payDaysDetail", {
          payable: formatQuantity(data.days.payable),
          working: formatQuantity(data.days.working),
          unpaid: formatQuantity(data.days.unpaid),
          absent: formatQuantity(data.days.absent),
        })}
      </p>
    </Page>
  );
}
