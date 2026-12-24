import { useQueryPage } from "../queryState";
import {
  payrollImportTemplatesCreate,
  payrollImportTemplatesList,
  payrollImportsCommit,
  payrollImportsGet,
  payrollImportsList,
  payrollImportsUpload,
  payrollImportsValidate,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FileUp, History, Upload } from "lucide-react";
import { useState, type FormEvent } from "react";

import { call } from "../api";
import { useOrgZone } from "../attendanceData";
import { downloadFrom } from "../components/LeaveBits";
import { useToast } from "../components/Toast";
import {
  Button,
  Checkbox,
  EmptyState,
  ErrorBanner,
  Loading,
  Notice,
  Page,
  Pager,
  SectionCard,
  Segmented,
  SelectField,
  StatusPill,
  TableWrap,
  TextField,
  fieldError,
} from "../components/ui";
import { useBranches, useDepartments } from "../data";
import { formatDateTime } from "../format";
import {
  as,
  currentMonth,
  monthName,
  recentMonths,
  usePayrollOn,
  type PayImportBatch,
  type PayImportTemplate,
} from "../payrollData";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { NotFound } from "./Status";

const HISTORY_PAGE = 10;

const words = (text: string): string =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .sort()
    .join(" ");

/** The columns whose names match a field ("Days present" and "present_days" are the same). */
function suggestMapping(batch: PayImportBatch, hasHeader: boolean): Record<string, string> {
  const result: Record<string, string> = {};
  if (!hasHeader) return result;
  for (const field of batch.fields) {
    const wanted = [words(field.field), words(field.label)];
    const found = batch.columns.find((column) => column && wanted.includes(words(column)));
    if (found) result[field.field] = found;
  }
  return result;
}

const stringMap = (mapping: Record<string, string | number>): Record<string, string> =>
  Object.fromEntries(Object.entries(mapping).map(([k, v]) => [k, String(v)]));

/** What the server stores: a column name with a header row, else the 1-based column number. */
function mappingBody(
  batch: PayImportBatch,
  hasHeader: boolean,
  mapping: Record<string, string>,
): Record<string, string | number> {
  const body: Record<string, string | number> = {};
  for (const [field, column] of Object.entries(mapping)) {
    if (!column) continue;
    if (hasHeader) body[field] = column;
    else {
      const index = batch.columns.indexOf(column);
      body[field] = index >= 0 ? index + 1 : column;
    }
  }
  return body;
}

const STATUS_TONE: Record<string, "success" | "neutral" | "warning" | "danger"> = {
  uploaded: "neutral",
  validated: "warning",
  committed: "success",
  failed: "danger",
};
const statusText = (status: string) =>
  ({
    uploaded: t("payImportUploaded"),
    validated: t("payImportValidated"),
    committed: t("payImportCommitted"),
    failed: t("payImportFailed"),
  })[status] ?? status;

// --- step 1: upload ------------------------------------------------------------------------------

function UploadForm({
  templates,
  onUploaded,
}: {
  templates: PayImportTemplate[];
  onUploaded: (batch: PayImportBatch) => void;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [kind, setKind] = useState("attendance");
  const zone = useOrgZone();
  const [month, setMonth] = useState(currentMonth(zone));
  const [template, setTemplate] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [missing, setMissing] = useState(false);
  const [branch, setBranch] = useState("");
  const [department, setDepartment] = useState("");
  const [sampleFailed, setSampleFailed] = useState(false);
  const branches = useBranches();
  const departments = useDepartments();
  const upload = useMutation({
    mutationFn: () =>
      call(
        payrollImportsUpload({
          body: {
            file: file as unknown as string,
            kind,
            month,
            ...(template ? { template_id: template } : {}),
          },
        }),
      ).then((r) => as<PayImportBatch>(r)),
    onSuccess: (batch) => {
      toast(t("payFileUploaded"));
      void queryClient.invalidateQueries({ queryKey: ["payroll", "imports"] });
      onUploaded(batch);
    },
  });
  const ofKind = templates.filter((x) => x.kind === kind);
  return (
    <SectionCard title={t("payImportNew")} description={t("payImportNewDescription")}>
      <form
        noValidate
        className="form-stack"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          if (!file) {
            setMissing(true);
            return;
          }
          setMissing(false);
          upload.mutate();
        }}
      >
        <ErrorBanner error={upload.error} />
        <Segmented
          label={t("payImportKind")}
          name="pay-import-kind"
          value={kind}
          onChange={(value) => {
            setKind(value);
            setTemplate("");
          }}
          options={[
            { value: "attendance", label: t("payImportAttendance") },
            { value: "adjustments", label: t("payImportAdjustments") },
          ]}
        />
        <section aria-labelledby="pay-sample-title" className="form-stack">
          <h3 id="pay-sample-title">{t("paySampleTitle")}</h3>
          <p className="muted">{t("paySampleHelp")}</p>
          {sampleFailed ? <ErrorBanner error={new Error("download")} /> : null}
          <div className="form-grid">
            <SelectField
              label={t("paySampleBranch")}
              value={branch}
              onChange={(event) => setBranch(event.target.value)}
              options={[
                { value: "", label: t("paySampleAllBranches") },
                ...(branches.data ?? []).map((b) => ({ value: b.id, label: b.name })),
              ]}
            />
            <SelectField
              label={t("paySampleDepartment")}
              value={department}
              onChange={(event) => setDepartment(event.target.value)}
              options={[
                { value: "", label: t("paySampleAllDepartments") },
                ...(departments.data ?? []).map((d) => ({ value: d.id, label: d.name })),
              ]}
            />
          </div>
          <div className="form-actions">
            <Button
              icon={Download}
              onClick={() => {
                setSampleFailed(false);
                const place = branches.data?.find((b) => b.id === branch)?.name;
                const query =
                  `kind=${kind}&month=${month}` +
                  (branch ? `&branch=${branch}` : "") +
                  (department ? `&department=${department}` : "");
                downloadFrom(
                  `/api/v1/payroll/imports/sample?${query}`,
                  `payroll-${kind}-sample-${place ? place.toLowerCase().replace(/[^a-z0-9]+/g, "-") : "all"}-${month}.csv`,
                ).catch(() => setSampleFailed(true));
              }}
            >
              {t("paySampleDownload")}
            </Button>
          </div>
        </section>
        <h3>{t("payUploadTitle")}</h3>
        <div className="form-grid">
          <SelectField
            label={t("payMonth")}
            value={month}
            onChange={(event) => setMonth(event.target.value)}
            options={recentMonths(18, zone)}
            error={fieldError(upload.error, "month")}
          />
          <SelectField
            label={t("payTemplate")}
            value={template}
            onChange={(event) => setTemplate(event.target.value)}
            options={[
              { value: "", label: t("payNoTemplate") },
              ...ofKind.map((x) => ({ value: x.id, label: x.name })),
            ]}
            error={fieldError(upload.error, "template_id")}
          />
          <TextField
            label={t("payFile")}
            type="file"
            accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            hint={t("payFileHint")}
            onChange={(event) => {
              setFile(event.target.files?.[0] ?? null);
              setMissing(false);
            }}
            error={missing ? t("payChooseFile") : fieldError(upload.error, "file")}
          />
        </div>
        <div className="form-actions">
          <Button kind="primary" type="submit" icon={Upload} busy={upload.isPending}>
            {t("payUploadContinue")}
          </Button>
        </div>
      </form>
    </SectionCard>
  );
}

// --- step 2 and 3: map, check, import ----------------------------------------------------------

function Review({
  initial,
  templates,
  onDone,
}: {
  initial: PayImportBatch;
  templates: PayImportTemplate[];
  onDone: () => void;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [batch, setBatch] = useState(initial);
  const [hasHeader, setHasHeader] = useState(initial.has_header);
  const [mapping, setMapping] = useState<Record<string, string>>(() =>
    Object.keys(initial.mapping).length > 0
      ? stringMap(initial.mapping)
      : suggestMapping(initial, initial.has_header),
  );
  const [skip, setSkip] = useState(false);
  const [templateName, setTemplateName] = useState("");
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["payroll"] });
  const validate = useMutation({
    mutationFn: () =>
      call(
        payrollImportsValidate({
          path: { batch_id: batch.id },
          body: { mapping: mappingBody(batch, hasHeader, mapping), has_header: hasHeader },
        }),
      ).then((r) => as<PayImportBatch>(r)),
    onSuccess: (next) => {
      setBatch(next);
      void refresh();
    },
  });
  const commit = useMutation({
    mutationFn: () =>
      call(
        payrollImportsCommit({ path: { batch_id: batch.id }, body: { skip_invalid: skip } }),
      ).then((r) => as<PayImportBatch>(r)),
    onSuccess: (next) => {
      setBatch(next);
      toast(t("payImportDone", { n: next.imported_rows }));
      void refresh();
    },
  });
  const saveTemplate = useMutation({
    mutationFn: () =>
      call(
        payrollImportTemplatesCreate({
          body: {
            name: templateName.trim(),
            kind: batch.kind,
            column_mapping: mappingBody(batch, hasHeader, mapping),
            has_header: hasHeader,
            sheet_name: batch.sheet_name,
          },
        }),
      ),
    onSuccess: () => {
      toast(t("payTemplateSaved"));
      setTemplateName("");
      void queryClient.invalidateQueries({ queryKey: ["payroll", "templates"] });
    },
  });
  const applyTemplate = (id: string) => {
    const found = templates.find((x) => x.id === id);
    if (!found) return;
    setHasHeader(found.has_header);
    setMapping(stringMap(found.column_mapping));
  };
  const committed = batch.status === "committed";
  const checked = batch.status === "validated";
  const hasErrors = batch.error_rows > 0;
  const showParsed = batch.preview.some((row) => Object.keys(row.parsed ?? {}).length > 0);
  const fieldLabel = (b: PayImportBatch, name: string): string =>
    b.fields.find((f) => f.field === name)?.label ?? name;
  const required = batch.fields.filter((f) => f.required).map((f) => f.field);
  const ready = required.every((field) => mapping[field]);
  const ofKind = templates.filter((x) => x.kind === batch.kind);
  return (
    <>
      <SectionCard
        title={t("payImportFileTitle", { name: batch.file_name })}
        description={t("payImportFileMeta", {
          kind: batch.kind === "attendance" ? t("payImportAttendance") : t("payImportAdjustments"),
          month: batch.month ? monthName(batch.month) : "",
        })}
        actions={
          <Button onClick={onDone}>
            {committed ? t("payImportAnother") : t("payImportStartOver")}
          </Button>
        }
      >
        {committed ? (
          <Notice>
            {t("payImportDone", { n: batch.imported_rows })}{" "}
            {batch.error_rows > 0 ? t("payImportSkipped", { n: batch.error_rows }) : ""}
          </Notice>
        ) : (
          <div className="form-stack">
            <ErrorBanner error={validate.error ?? commit.error} />
            <Checkbox
              label={t("payFirstRowNames")}
              checked={hasHeader}
              onChange={(event) => {
                setHasHeader(event.target.checked);
                setMapping(suggestMapping(batch, event.target.checked));
              }}
            />
            {ofKind.length > 0 ? (
              <SelectField
                label={t("payApplyTemplate")}
                value=""
                onChange={(event) => applyTemplate(event.target.value)}
                options={[
                  { value: "", label: t("payChooseTemplate") },
                  ...ofKind.map((x) => ({ value: x.id, label: x.name })),
                ]}
              />
            ) : null}
            <fieldset className="pay-mapping">
              <legend>{t("payMapColumns")}</legend>
              <p className="pay-hint">{t("payMapHint")}</p>
              <div className="form-grid">
                {batch.fields.map((field) => (
                  <SelectField
                    key={field.field}
                    label={field.required ? `${field.label} (${t("payRequired")})` : field.label}
                    value={mapping[field.field] ?? ""}
                    onChange={(event) =>
                      setMapping({ ...mapping, [field.field]: event.target.value })
                    }
                    options={[
                      { value: "", label: t("payNotInFile") },
                      ...batch.columns
                        .filter((column) => column !== "")
                        .map((column) => ({ value: column, label: column })),
                    ]}
                  />
                ))}
              </div>
            </fieldset>
            <div className="form-actions">
              <Button
                kind="primary"
                disabled={!ready}
                busy={validate.isPending}
                onClick={() => validate.mutate()}
              >
                {t("payCheckFile")}
              </Button>
              {!ready ? <span className="muted">{t("payMapRequired")}</span> : null}
            </div>
            <div className="pay-template-save">
              <TextField
                label={t("paySaveAsTemplate")}
                value={templateName}
                maxLength={100}
                hint={t("payTemplateHint")}
                onChange={(event) => setTemplateName(event.target.value)}
                error={fieldError(saveTemplate.error, "name")}
              />
              <Button
                disabled={!templateName.trim() || !ready}
                busy={saveTemplate.isPending}
                onClick={() => saveTemplate.mutate()}
              >
                {t("payTemplateSave")}
              </Button>
            </div>
            <ErrorBanner error={saveTemplate.error} />
          </div>
        )}
      </SectionCard>
      {checked || committed ? (
        <SectionCard title={t("payImportResult")} flush>
          <div className="stat-row pay-stat-row">
            <div className="stat">
              <span className="stat-label">{t("payRowsTotal")}</span>
              <span className="stat-value">{batch.total_rows}</span>
            </div>
            <div className="stat">
              <span className="stat-label">{t("payRowsValid")}</span>
              <span className="stat-value">{batch.valid_rows}</span>
            </div>
            <div className="stat">
              <span className="stat-label">{t("payRowsProblems")}</span>
              <span className="stat-value">{batch.error_rows}</span>
            </div>
          </div>
          {hasErrors ? (
            <TableWrap label={t("payRowProblems")}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">{t("payRow")}</th>
                    <th scope="col">{t("payProblem")}</th>
                  </tr>
                </thead>
                <tbody>
                  {batch.errors.map((e) => (
                    <tr key={e.row}>
                      <td>{t("payRowNumber", { n: e.row })}</td>
                      <td>{e.errors.map((x) => x.message).join(" ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          ) : (
            <p className="pay-hint pay-pad">{t("payNoProblems")}</p>
          )}
          {batch.preview.length > 0 ? (
            <TableWrap label={t("payPreview")}>
              <table className="data-table pay-preview">
                <caption className="pay-caption">{t("payPreviewCaption")}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t("payRow")}</th>
                    {batch.columns.map((column, i) => (
                      <th key={`${i}-${column}`} scope="col">
                        {column || t("payUnnamedColumn", { n: i + 1 })}
                      </th>
                    ))}
                    {showParsed ? <th scope="col">{t("payPreviewSaved")}</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {batch.preview.map((row) => (
                    <tr
                      key={row.row}
                      className={row.errors.length > 0 ? "pay-row-problem" : undefined}
                    >
                      <td>
                        {row.row}
                        {row.errors.length > 0 ? (
                          <span className="sr-only"> {t("payRowHasProblem")}</span>
                        ) : null}
                      </td>
                      {batch.columns.map((_, i) => (
                        <td key={i}>{row.values[i] ?? ""}</td>
                      ))}
                      {showParsed ? (
                        <td>
                          {Object.entries(row.parsed ?? {})
                            .map(([name, value]) => `${fieldLabel(batch, name)}: ${value}`)
                            .join(", ")}
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          ) : null}
          {checked ? (
            <div className="pay-commit">
              {hasErrors ? (
                <>
                  <Notice>{t("payFixOrSkip")}</Notice>
                  <Checkbox
                    label={t("paySkipInvalid")}
                    checked={skip}
                    onChange={(event) => setSkip(event.target.checked)}
                  />
                </>
              ) : null}
              <div className="form-actions">
                <Button
                  kind="primary"
                  icon={FileUp}
                  disabled={batch.valid_rows === 0 || (hasErrors && !skip)}
                  busy={commit.isPending}
                  onClick={() => commit.mutate()}
                >
                  {t("payImportNow")}
                </Button>
                {hasErrors ? <Button onClick={onDone}>{t("payUploadCorrected")}</Button> : null}
              </div>
            </div>
          ) : null}
        </SectionCard>
      ) : null}
    </>
  );
}

// --- page ----------------------------------------------------------------------------------------

export function PayrollImports() {
  const { me } = useSession();
  const on = usePayrollOn("imports");
  const mayImport = can(me, "payroll.import.manage");
  const [batch, setBatch] = useState<PayImportBatch | null>(null);
  const [page, setPage] = useQueryPage();
  const templates = useQuery({
    enabled: on && mayImport,
    queryKey: ["payroll", "templates"],
    queryFn: () => call(payrollImportTemplatesList()).then((r) => as<PayImportTemplate[]>(r)),
    retry: false,
  });
  const history = useQuery({
    enabled: on && mayImport,
    queryKey: ["payroll", "imports", page],
    queryFn: () =>
      call(payrollImportsList({ query: { page, page_size: HISTORY_PAGE } })).then((r) =>
        as<{ count: number; results: PayImportBatch[] }>(r),
      ),
    retry: false,
  });
  const open = useMutation({
    mutationFn: (id: string) =>
      call(payrollImportsGet({ path: { batch_id: id } })).then((r) => as<PayImportBatch>(r)),
    onSuccess: setBatch,
  });
  if (!on || !mayImport) return <NotFound />;
  const rows = history.data?.results ?? [];
  return (
    <Page title={t("payImportsTitle")} description={t("payImportsDescription")}>
      {batch ? (
        <Review
          key={batch.id}
          initial={batch}
          templates={templates.data ?? []}
          onDone={() => setBatch(null)}
        />
      ) : (
        <UploadForm templates={templates.data ?? []} onUploaded={setBatch} />
      )}
      <SectionCard title={t("payImportHistory")} flush>
        <ErrorBanner error={history.error ?? open.error} />
        {history.isPending ? (
          <Loading />
        ) : rows.length === 0 ? (
          <EmptyState icon={History} title={t("payNoImports")} body={t("payNoImportsBody")} />
        ) : (
          <>
            <TableWrap label={t("payImportHistory")}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">{t("payFile")}</th>
                    <th scope="col">{t("payMonth")}</th>
                    <th scope="col">{t("payImportKind")}</th>
                    <th scope="col">{t("status")}</th>
                    <th scope="col" className="cell-num">
                      {t("payRowsImported")}
                    </th>
                    <th scope="col">{t("payUploaded")}</th>
                    <th scope="col">
                      <span className="sr-only">{t("actions")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id}>
                      <td>{row.file_name}</td>
                      <td>{row.month ? monthName(row.month) : "—"}</td>
                      <td>
                        {row.kind === "attendance"
                          ? t("payImportAttendance")
                          : t("payImportAdjustments")}
                      </td>
                      <td>
                        <StatusPill tone={STATUS_TONE[row.status] ?? "neutral"}>
                          {statusText(row.status)}
                        </StatusPill>
                      </td>
                      <td className="cell-num">{row.imported_rows}</td>
                      <td>{formatDateTime(row.uploaded_at)}</td>
                      <td className="cell-end">
                        <Button
                          aria-label={t("payOpenImport", { name: row.file_name })}
                          onClick={() => open.mutate(row.id)}
                        >
                          {t("payOpen")}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
            <Pager
              page={page}
              pageSize={HISTORY_PAGE}
              count={history.data?.count ?? 0}
              onPage={setPage}
            />
          </>
        )}
      </SectionCard>
    </Page>
  );
}
