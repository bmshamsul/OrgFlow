import { payrollRunsList } from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, CircleCheck, Circle, WalletCards } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";

import { call } from "../api";
import { RunStatus } from "../components/PayrollBits";
import {
  ButtonLink,
  EmptyState,
  ErrorBanner,
  Loading,
  Page,
  SectionCard,
  TableWrap,
} from "../components/ui";
import {
  as,
  currentMonth,
  formatMoney,
  mayViewRuns,
  monthName,
  usePayrollOn,
  type PayRun,
} from "../payrollData";
import { useOrgZone } from "../attendanceData";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { NotFound } from "./Status";

type Step = { key: string; done: boolean; title: string; body: string; to?: string; cta?: string };

/** Where the current month stands and what to do next. */
function steps(run: PayRun | undefined, month: string, can_: (code: string) => boolean): Step[] {
  const list: Step[] = [];
  const name = monthName(month);
  if (can_("payroll.component.manage") || can_("payroll.structure.manage"))
    list.push({
      key: "setup",
      done: false,
      title: t("payStepSetup"),
      body: t("payStepSetupBody"),
      to: "/payroll/settings",
      cta: t("payStepSetupCta"),
    });
  if (can_("payroll.salary.manage"))
    list.push({
      key: "salaries",
      done: false,
      title: t("payStepSalaries"),
      body: t("payStepSalariesBody"),
      to: "/employees",
      cta: t("payStepSalariesCta"),
    });
  if (can_("payroll.input.manage"))
    list.push({
      key: "inputs",
      done: Boolean(run && run.status !== "draft"),
      title: t("payStepInputs", { month: name }),
      body: t("payStepInputsBody"),
      to: "/payroll/inputs",
      cta: t("payStepInputsCta"),
    });
  if (can_("payroll.import.manage"))
    list.push({
      key: "imports",
      done: false,
      title: t("payStepImports"),
      body: t("payStepImportsBody"),
      to: "/payroll/imports",
      cta: t("payStepImportsCta"),
    });
  if (can_("payroll.run.process") || can_("payroll.run.finalize") || can_("payroll.run.view")) {
    const to = run ? `/payroll/runs/${run.id}` : "/payroll/runs";
    if (!run)
      list.push({
        key: "run",
        done: false,
        title: t("payStepStart", { month: name }),
        body: t("payStepStartBody"),
        to,
        cta: t("payStartRun"),
      });
    else if (run.status === "draft")
      list.push({
        key: "run",
        done: false,
        title: t("payStepCalculate", { month: name }),
        body: t("payStepCalculateBody"),
        to,
        cta: t("payOpenRun", { month: name }),
      });
    else if (run.status === "calculating")
      list.push({
        key: "run",
        done: false,
        title: t("payStepCalculating"),
        body: t("payStepCalculatingBody"),
        to,
        cta: t("payOpenRun", { month: name }),
      });
    else if (run.status === "calculated")
      list.push({
        key: "run",
        done: false,
        title: run.stale ? t("payStepRecalculate") : t("payStepReview"),
        body: run.stale ? t("payStepRecalculateBody") : t("payStepReviewBody"),
        to,
        cta: t("payOpenRun", { month: name }),
      });
    else {
      const published = run.payslips.total > 0 && run.payslips.pending === 0;
      list.push({
        key: "run",
        done: published,
        title: published ? t("payStepDone", { month: name }) : t("payStepPublish"),
        body: published ? t("payStepDoneBody", { n: run.payslips.total }) : t("payStepPublishBody"),
        to,
        cta: t("payOpenRun", { month: name }),
      });
    }
  }
  return list;
}

function StepRow({ step }: { step: Step }): ReactNode {
  const Icon = step.done ? CircleCheck : Circle;
  return (
    <li className={`pay-step${step.done ? " pay-step-done" : ""}`}>
      <Icon size={20} aria-hidden="true" />
      <div className="pay-step-text">
        <strong>{step.title}</strong>
        <span className="muted">
          {step.done ? <span className="sr-only">{t("payStepDoneLabel")}. </span> : null}
          {step.body}
        </span>
      </div>
      {step.to ? (
        <ButtonLink to={step.to} icon={ArrowRight}>
          {step.cta}
        </ButtonLink>
      ) : null}
    </li>
  );
}

export function PayrollHome() {
  const { me } = useSession();
  const on = usePayrollOn();
  const zone = useOrgZone();
  const maySee = mayViewRuns(me);
  const allowed =
    maySee ||
    ["input.manage", "import.manage", "component.manage", "structure.manage", "salary.manage"].some(
      (code) => can(me, `payroll.${code}`),
    );
  const runs = useQuery({
    enabled: on && maySee,
    queryKey: ["payroll", "runs", "home"],
    queryFn: () =>
      call(payrollRunsList({ query: { page: 1, page_size: 6 } })).then((r) =>
        as<{ count: number; results: PayRun[] }>(r),
      ),
    retry: false,
  });
  if (!on || !allowed) return <NotFound />;
  const month = currentMonth(zone);
  const rows = runs.data?.results ?? [];
  // The run this page is about: the current month's, else the newest unfinished one, else the latest.
  const focus =
    rows.find((r) => r.month === month) ?? rows.find((r) => r.status !== "finalized") ?? rows[0];
  const list = steps(focus, focus?.month ?? month, (code) => can(me, code));
  return (
    <Page title={t("payHomeTitle")} description={t("payHomeDescription")}>
      <SectionCard
        title={t("payNextSteps", { month: monthName(focus?.month ?? month) })}
        description={focus ? undefined : t("payNoRunYet", { month: monthName(month) })}
        actions={focus ? <RunStatus status={focus.status} stale={focus.stale} /> : undefined}
      >
        {runs.isPending && maySee ? (
          <Loading />
        ) : (
          <ol className="pay-steps">
            {list.map((step) => (
              <StepRow key={step.key} step={step} />
            ))}
          </ol>
        )}
        <ErrorBanner error={runs.error} />
      </SectionCard>
      {maySee ? (
        <SectionCard
          title={t("payRecentRuns")}
          flush
          actions={<ButtonLink to="/payroll/runs">{t("payAllRuns")}</ButtonLink>}
        >
          {rows.length === 0 && !runs.isPending ? (
            <EmptyState icon={WalletCards} title={t("payNoRuns")} />
          ) : (
            <TableWrap label={t("payRecentRuns")}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">{t("payMonth")}</th>
                    <th scope="col">{t("status")}</th>
                    <th scope="col" className="cell-num">
                      {t("payPeople")}
                    </th>
                    <th scope="col" className="cell-num">
                      {t("payNet")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((run) => (
                    <tr key={run.id}>
                      <td>
                        <Link to={`/payroll/runs/${run.id}`}>{monthName(run.month)}</Link>
                      </td>
                      <td>
                        <RunStatus status={run.status} stale={run.stale} />
                      </td>
                      <td className="cell-num">{run.employee_count}</td>
                      <td className="cell-num">{formatMoney(run.totals.net, run.currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
        </SectionCard>
      ) : null}
    </Page>
  );
}
