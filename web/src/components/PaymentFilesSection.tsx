import {
  payrollRunPaymentFilesCreate,
  payrollSettlementPaymentFilesCreate,
  payrollSettlementPaymentFilesList,
} from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Download, FileSpreadsheet } from "lucide-react";
import { useState, type FormEvent } from "react";

import { call } from "../api";
import { formatDateTime } from "../format";
import {
  reasonText,
  usePaymentLayouts,
  useRunPaymentFiles,
  type PaymentExport,
} from "../paymentData";
import { formatMoney } from "../payrollData";
import { t } from "../strings";
import { downloadFrom } from "./LeaveBits";
import {
  Button,
  EmptyState,
  ErrorBanner,
  Loading,
  Notice,
  SectionCard,
  SelectField,
  TableWrap,
} from "./ui";

function Summary({ made }: { made: PaymentExport }) {
  return (
    <div className="pf-summary" role="status" aria-label={t("pfGenerated")}>
      <p>
        <strong>{t("pfGenerated")}:</strong> {made.filename}
      </p>
      <div className="stat-row pay-stat-row">
        <div className="stat">
          <span className="stat-label">{t("pfIncluded")}</span>
          <span className="stat-value" data-testid="pf-included">
            {made.included_count}
          </span>
        </div>
        <div className="stat">
          <span className="stat-label">{t("pfTotal")}</span>
          <span className="stat-value" data-testid="pf-total">
            {formatMoney(made.total, made.currency)}
          </span>
        </div>
      </div>
      {made.excluded.length === 0 ? (
        <p className="muted">{t("pfExcludedNone")}</p>
      ) : (
        <>
          <h4>
            {t("pfExcluded")} ({made.excluded.length})
          </h4>
          <ul className="pf-excluded">
            {made.excluded.map((e) => (
              <li key={e.employee_code}>
                {e.employee_name} ({e.employee_code}): {reasonText(e.reason, e.reason_text)}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** Finalized run: make the bank or wallet file, see who was left out, download it again later. */
export function PaymentFilesSection({
  runId,
  settlementId,
}: {
  runId?: string;
  /** A final settlement instead of a run: the same layouts, one person. */
  settlementId?: string;
}) {
  const queryClient = useQueryClient();
  const layouts = usePaymentLayouts(true, false);
  const ownerId = settlementId ?? runId ?? "";
  const runFiles = useRunPaymentFiles(ownerId, !settlementId);
  const settlementFiles = useQuery({
    enabled: Boolean(settlementId),
    queryKey: ["payroll", "payment-files", "settlement", settlementId],
    queryFn: () =>
      call(payrollSettlementPaymentFilesList({ path: { settlement_id: settlementId ?? "" } })).then(
        (rows) => rows as unknown as PaymentExport[],
      ),
    retry: false,
  });
  const earlier = settlementId ? settlementFiles : runFiles;
  const [layoutId, setLayoutId] = useState("");
  const [made, setMade] = useState<PaymentExport | null>(null);
  const [failed, setFailed] = useState(false);
  const rows = layouts.data ?? [];
  const chosen = layoutId || rows[0]?.id || "";
  const create = useMutation({
    mutationFn: () =>
      settlementId
        ? call(
            payrollSettlementPaymentFilesCreate({
              path: { settlement_id: settlementId },
              body: { layout_id: chosen },
            }),
          )
        : call(
            payrollRunPaymentFilesCreate({
              path: { run_id: runId ?? "" },
              body: { layout_id: chosen },
            }),
          ),
    onSuccess: (result) => {
      setMade(result as unknown as PaymentExport);
      void queryClient.invalidateQueries({ queryKey: ["payroll", "payment-files"] });
    },
  });
  const download = (file: PaymentExport) => {
    setFailed(false);
    downloadFrom(
      settlementId
        ? `/api/v1/payroll/settlements/${settlementId}/payment-files/${file.id}/download`
        : `/api/v1/payroll/runs/${runId}/payment-files/${file.id}/download`,
      file.filename,
    ).catch(() => setFailed(true));
  };
  const problems = (create.error as { details?: { field: string; message: string }[] } | null)
    ?.details;
  return (
    <SectionCard title={t("pfFilesTitle")} description={t("pfFilesDescription")}>
      {layouts.isPending ? (
        <Loading />
      ) : rows.length === 0 ? (
        <Notice>{t("pfNoActiveLayouts")}</Notice>
      ) : (
        <form
          noValidate
          className="form-stack"
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            setMade(null);
            create.mutate();
          }}
        >
          <SelectField
            label={t("pfChooseLayout")}
            value={chosen}
            onChange={(e) => setLayoutId(e.target.value)}
            options={rows.map((l) => ({ value: l.id, label: l.name }))}
          />
          <ErrorBanner error={create.error} />
          {problems && problems.length > 0 ? (
            <ul className="pf-excluded">
              {problems.slice(0, 20).map((p, i) => (
                <li key={i}>
                  {p.field}: {p.message}
                </li>
              ))}
            </ul>
          ) : null}
          <div>
            <Button kind="primary" type="submit" icon={FileSpreadsheet} busy={create.isPending}>
              {t("pfGenerate")}
            </Button>
          </div>
        </form>
      )}
      {made ? (
        <>
          <Summary made={made} />
          <div>
            <Button
              icon={Download}
              aria-label={t("pfDownloadFor", { name: made.filename })}
              onClick={() => download(made)}
            >
              {t("pfDownload")}
            </Button>
          </div>
        </>
      ) : null}
      {failed ? <ErrorBanner error={new Error("download")} /> : null}
      <h4>{t("pfEarlierFiles")}</h4>
      <ErrorBanner error={earlier.error} />
      {earlier.isPending ? (
        <Loading />
      ) : (earlier.data ?? []).length === 0 ? (
        <EmptyState icon={FileSpreadsheet} title={t("pfNoFiles")} />
      ) : (
        <TableWrap label={t("pfEarlierFiles")}>
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">{t("pfFileMade")}</th>
                <th scope="col">{t("pfFileLayout")}</th>
                <th scope="col" className="cell-num">
                  {t("pfIncluded")}
                </th>
                <th scope="col" className="cell-num">
                  {t("pfTotal")}
                </th>
                <th scope="col">
                  <span className="sr-only">{t("actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {(earlier.data ?? []).map((file) => (
                <tr key={file.id}>
                  <td>{formatDateTime(file.created_at)}</td>
                  <td>{file.layout.name}</td>
                  <td className="cell-num">{file.included_count}</td>
                  <td className="cell-num">{formatMoney(file.total, file.currency)}</td>
                  <td className="cell-end">
                    <Button
                      icon={Download}
                      aria-label={t("pfDownloadFor", { name: file.filename })}
                      onClick={() => download(file)}
                    >
                      {t("pfDownload")}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
    </SectionCard>
  );
}
