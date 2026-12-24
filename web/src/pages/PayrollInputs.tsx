import { useQueryPage, useQueryState } from "../queryState";
import { payrollInputsGet, payrollInputsSave } from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Users } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";

import { call } from "../api";
import { MonthSwitch } from "../components/AttendanceBits";
import { Modal } from "../components/Dialog";
import { SourceBadge } from "../components/PayrollBits";
import { useToast } from "../components/Toast";
import {
  Button,
  EmptyState,
  ErrorBanner,
  IconButton,
  Loading,
  Notice,
  Page,
  Pager,
  SearchField,
  SectionCard,
  TableWrap,
  TextField,
  fieldError,
} from "../components/ui";
import {
  INPUT_FIELDS,
  as,
  currentMonth,
  formatQuantity,
  inputFieldLabel,
  sourceLabel,
  usePayrollOn,
  type InputField,
  type PayInputRow,
} from "../payrollData";
import { useOrgZone } from "../attendanceData";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { NotFound } from "./Status";

const PAGE_SIZE = 20;

type Grid = {
  count: number;
  results: PayInputRow[];
  period: { month: string; status: string };
};

function EditForm({
  row,
  month,
  onClose,
}: {
  row: PayInputRow;
  month: string;
  onClose: () => void;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const manual = row.by_source.manual ?? {};
  const initial = Object.fromEntries(
    INPUT_FIELDS.map((f) => [
      f,
      manual[f] === null || manual[f] === undefined ? "" : String(manual[f]),
    ]),
  ) as Record<InputField, string>;
  const [values, setValues] = useState(initial);
  const save = useMutation({
    mutationFn: () => {
      const changed: Record<string, string | null> = {};
      for (const field of INPUT_FIELDS)
        if (values[field].trim() !== initial[field])
          changed[field] = values[field].trim() === "" ? null : values[field].trim();
      return call(
        payrollInputsSave({
          path: { month },
          body: { rows: [{ employee_id: row.employee.id, ...changed }] },
        }),
      );
    },
    onSuccess: () => {
      toast(t("payInputsSaved"));
      void queryClient.invalidateQueries({ queryKey: ["payroll"] });
      onClose();
    },
  });
  const otherSources = (field: InputField): string => {
    const parts = (["import", "attendance"] as const)
      .map((source) => {
        const value = row.by_source[source]?.[field];
        return value === null || value === undefined
          ? null
          : `${sourceLabel(source)}: ${formatQuantity(value)}`;
      })
      .filter(Boolean);
    return parts.length > 0 ? parts.join(" · ") : t("payNoOtherSource");
  };
  return (
    <form
      noValidate
      className="form-stack"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <ErrorBanner error={save.error} />
      <p className="pay-hint">{t("payManualHint")}</p>
      <div className="form-grid">
        {INPUT_FIELDS.map((field) => (
          <TextField
            key={field}
            label={inputFieldLabel(field)}
            type="number"
            min="0"
            step={field === "late_count" ? "1" : "0.01"}
            value={values[field]}
            placeholder={row.values[field] !== undefined ? formatQuantity(row.values[field]) : ""}
            hint={otherSources(field)}
            onChange={(event) => setValues({ ...values, [field]: event.target.value })}
            error={fieldError(save.error, `rows.0.${field}`)}
          />
        ))}
      </div>
      <div className="dialog-actions">
        <Button onClick={onClose}>{t("cancel")}</Button>
        <Button kind="primary" type="submit" busy={save.isPending}>
          {t("save")}
        </Button>
      </div>
    </form>
  );
}

export function PayrollInputs() {
  const { me } = useSession();
  const on = usePayrollOn("runs");
  const zone = useOrgZone();
  const [month, setMonth] = useQueryState("month", currentMonth(zone));
  const [page, setPage] = useQueryPage();
  const [q, setQ] = useQueryState("q", "", { replace: true });
  const [text, setText] = useState(q);
  const [editing, setEditing] = useState<PayInputRow | null>(null);
  useEffect(() => {
    if (text.trim() === q) return;
    // Writing q resets the page; typing replaces the history entry instead of adding one.
    const timer = window.setTimeout(() => setQ(text.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [text, q, setQ]);
  const mayManage = can(me, "payroll.input.manage");
  const grid = useQuery({
    enabled: on && mayManage,
    queryKey: ["payroll", "inputs", month, page, q],
    queryFn: () =>
      call(
        payrollInputsGet({
          path: { month },
          query: { page, page_size: PAGE_SIZE, q: q || undefined },
        }),
      ).then((r) => as<Grid>(r)),
    retry: false,
  });
  if (!on || !mayManage) return <NotFound />;
  const rows = grid.data?.results ?? [];
  const finalized = grid.data?.period.status === "finalized";
  return (
    <Page title={t("payInputsTitle")} description={t("payInputsDescription")}>
      <Notice>{t("payPrecedence")}</Notice>
      {finalized ? <Notice>{t("payInputsFinalized")}</Notice> : null}
      <SectionCard flush>
        <div className="toolbar toolbar-fields">
          <MonthSwitch
            month={month}
            onChange={(m) => {
              setMonth(m);
              setPage(1);
            }}
          />
          <SearchField
            label={t("paySearchPeople")}
            placeholder={t("paySearchPeople")}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        </div>
        <ErrorBanner error={grid.error} />
        {grid.isPending ? (
          <Loading />
        ) : rows.length === 0 ? (
          <EmptyState icon={Users} title={t("payNoPeople")} body={t("payNoPeopleBody")} />
        ) : (
          <>
            <TableWrap label={t("payInputsTitle")}>
              <table className="data-table pay-grid">
                <thead>
                  <tr>
                    <th scope="col">{t("payEmployee")}</th>
                    {INPUT_FIELDS.map((field) => (
                      <th key={field} scope="col" className="cell-num">
                        {inputFieldLabel(field)}
                      </th>
                    ))}
                    <th scope="col">
                      <span className="sr-only">{t("actions")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.employee.id}>
                      <td>
                        <strong>{row.employee.full_name}</strong>
                        <div className="muted">{row.employee.employee_code}</div>
                      </td>
                      {INPUT_FIELDS.map((field) => (
                        <td key={field} className="cell-num">
                          {row.values[field] === undefined ? (
                            <span className="muted">—</span>
                          ) : (
                            <>
                              <span>{formatQuantity(row.values[field])}</span>
                              <div>
                                <SourceBadge source={row.sources[field] ?? "manual"} />
                              </div>
                            </>
                          )}
                        </td>
                      ))}
                      <td className="cell-end">
                        {finalized ? null : (
                          <IconButton
                            icon={Pencil}
                            label={t("payEditInputsOf", { name: row.employee.full_name })}
                            onClick={() => setEditing(row)}
                          />
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
            <Pager
              page={page}
              pageSize={PAGE_SIZE}
              count={grid.data?.count ?? 0}
              onPage={setPage}
            />
          </>
        )}
      </SectionCard>
      <Modal
        open={editing !== null}
        wide
        title={t("payInputsOf", { name: editing?.employee.full_name ?? "" })}
        onClose={() => setEditing(null)}
      >
        {editing ? <EditForm row={editing} month={month} onClose={() => setEditing(null)} /> : null}
      </Modal>
    </Page>
  );
}
