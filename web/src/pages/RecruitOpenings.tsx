import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Briefcase, ClipboardList, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";

import { ApiError } from "../api";
import { Modal } from "../components/Dialog";
import { TextArea } from "../components/LeaveBits";
import { BranchSelect, DepartmentSelect } from "../components/OrgChoice";
import { useToast } from "../components/Toast";
import {
  Button,
  EmptyState,
  ErrorBanner,
  FilterSelect,
  Loading,
  Page,
  Pager,
  SectionCard,
  SelectField,
  StatusPill,
  TableWrap,
  TextField,
  fieldError,
} from "../components/ui";
import { formatDate } from "../format";
import { can } from "../permissions";
import { useQueryPage, useQueryState } from "../queryState";
import {
  EMPLOYMENT_TYPES,
  MANAGE,
  queryString,
  rapi,
  statusLabel,
  typeLabel,
  useRecruitOn,
  type Opening,
  type Page as PageOf,
  type PositionRequest,
} from "../recruitData";
import { useSession } from "../session";
import { t } from "../strings";
import { NotFound } from "./Status";

const tone = (status: string) =>
  status === "approved" || status === "published"
    ? "success"
    : status === "rejected"
      ? "danger"
      : status === "submitted"
        ? "warning"
        : "neutral";

export const StatusBadge = ({ status }: { status: string }) => (
  <StatusPill tone={tone(status)}>{statusLabel(status)}</StatusPill>
);

// --- position requests ---------------------------------------------------------------------------

const EMPTY = {
  title: "",
  department_id: "",
  branch_id: "",
  headcount: "1",
  employment_type: "full_time",
  salary_min: "",
  salary_max: "",
  currency: "",
  reason: "",
  wanted_start: "",
};

function RequestDialog({ onClose }: { onClose: () => void }) {
  const { me } = useSession();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState(EMPTY);
  const [missing, setMissing] = useState<Record<string, string>>({});
  const money = can(me, MANAGE);
  const send = useMutation({
    mutationFn: () =>
      rapi<PositionRequest>("recruitment/positions", "POST", {
        ...draft,
        headcount: Number(draft.headcount || "0"),
        branch_id: draft.branch_id || null,
        wanted_start: draft.wanted_start || null,
        ...(money ? {} : { salary_min: null, salary_max: null, currency: "" }),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["recruitment", "positions"] });
      toast(t("recRequestSent"));
      onClose();
    },
  });
  const set = (name: keyof typeof EMPTY) => (value: string) =>
    setDraft((old) => ({ ...old, [name]: value }));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const problems: Record<string, string> = {};
    if (!draft.title.trim()) problems.title = t("needTitle");
    if (!draft.department_id) problems.department_id = t("selectDepartment");
    if (!draft.reason.trim()) problems.reason = t("needReason");
    setMissing(problems);
    if (Object.keys(problems).length === 0) send.mutate();
  };
  const server = send.error;
  return (
    <Modal open title={t("recAskPosition")} onClose={onClose} wide>
      <form onSubmit={submit} noValidate className="form-grid">
        <ErrorBanner error={server} />
        <TextField
          label={t("recPositionTitle")}
          required
          value={draft.title}
          onChange={(e) => set("title")(e.target.value)}
          error={missing.title ?? fieldError(server, "title")}
          autoFocus
        />
        <DepartmentSelect
          label={t("recDepartment")}
          required
          value={draft.department_id}
          onChange={set("department_id")}
          error={missing.department_id ?? fieldError(server, "department_id")}
        />
        <BranchSelect
          label={t("recOffice")}
          value={draft.branch_id}
          onChange={set("branch_id")}
          clearable
        />
        <TextField
          label={t("recHeadcount")}
          type="number"
          min={1}
          max={500}
          step={1}
          value={draft.headcount}
          onChange={(e) => set("headcount")(e.target.value)}
          error={fieldError(server, "headcount")}
        />
        <SelectField
          label={t("recEmploymentType")}
          value={draft.employment_type}
          onChange={(e) => set("employment_type")(e.target.value)}
          options={EMPLOYMENT_TYPES.map((value) => ({ value, label: typeLabel(value) }))}
        />
        <TextField
          label={t("recWantedStart")}
          type="date"
          value={draft.wanted_start}
          onChange={(e) => set("wanted_start")(e.target.value)}
          error={fieldError(server, "wanted_start")}
        />
        {money ? (
          <>
            <TextField
              label={t("recSalaryMin")}
              type="number"
              value={draft.salary_min}
              onChange={(e) => set("salary_min")(e.target.value)}
              error={fieldError(server, "salary_min")}
            />
            <TextField
              label={t("recSalaryMax")}
              type="number"
              value={draft.salary_max}
              onChange={(e) => set("salary_max")(e.target.value)}
              error={fieldError(server, "salary_max")}
            />
            <TextField
              label={t("recCurrency")}
              value={draft.currency}
              maxLength={3}
              hint={t("recSalaryHint")}
              onChange={(e) => set("currency")(e.target.value)}
              error={fieldError(server, "currency")}
            />
          </>
        ) : null}
        <TextArea
          label={t("recReason")}
          required
          value={draft.reason}
          onChange={(e) => set("reason")(e.target.value)}
          error={missing.reason ?? fieldError(server, "reason")}
        />
        <div className="dialog-actions">
          <Button onClick={onClose}>{t("cancel")}</Button>
          <Button kind="primary" type="submit" busy={send.isPending}>
            {t("recSend")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function PositionRequests() {
  const on = useRecruitOn("positions");
  const { me } = useSession();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [page, setPage] = useQueryPage();
  const [status, setStatus] = useQueryState("status", "");
  const [asking, setAsking] = useState(false);
  const mayAsk = can(me, "recruitment.position.request") || can(me, MANAGE);
  const list = useQuery({
    enabled: on,
    queryKey: ["recruitment", "positions", { page, status }],
    queryFn: () =>
      rapi<PageOf<PositionRequest>>(`recruitment/positions${queryString({ page, status })}`),
  });
  const withdraw = useMutation({
    mutationFn: (id: string) => rapi(`recruitment/positions/${id}/cancel`, "POST"),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["recruitment", "positions"] });
      toast(t("recWithdrawn"));
    },
  });
  if (!on || (!mayAsk && list.error instanceof ApiError && list.error.status === 403))
    return <NotFound />;
  return (
    <Page
      title={t("recPositionsTitle")}
      description={t("recPositionsDescription")}
      actions={
        mayAsk ? (
          <Button kind="primary" icon={Plus} onClick={() => setAsking(true)}>
            {t("recAskPosition")}
          </Button>
        ) : null
      }
    >
      <ErrorBanner error={withdraw.error} />
      <FilterSelect
        label={t("status")}
        value={status}
        onChange={(event) => {
          setStatus(event.target.value);
          setPage(1);
        }}
        options={[
          { value: "", label: t("all") },
          ...["submitted", "approved", "rejected", "cancelled"].map((value) => ({
            value,
            label: statusLabel(value),
          })),
        ]}
      />
      <SectionCard flush>
        {list.isLoading ? (
          <Loading />
        ) : list.error ? (
          <ErrorBanner error={list.error} />
        ) : list.data && list.data.results.length === 0 ? (
          <EmptyState icon={ClipboardList} title={t("recNoPositions")} />
        ) : (
          <TableWrap label={t("recPositionsTitle")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t("recPositionTitle")}</th>
                  <th>{t("recDepartment")}</th>
                  <th>{t("recHeadcount")}</th>
                  <th>{t("recRequestedBy")}</th>
                  <th>{t("status")}</th>
                  <th>{t("actions")}</th>
                </tr>
              </thead>
              <tbody>
                {list.data?.results.map((row) => (
                  <tr key={row.id}>
                    <td>
                      {row.title}
                      <div className="muted">{typeLabel(row.employment_type)}</div>
                    </td>
                    <td>{row.department.name}</td>
                    <td>{row.headcount}</td>
                    <td>
                      {row.requester.name}
                      <div className="muted">{formatDate(row.created_at)}</div>
                    </td>
                    <td>
                      <StatusBadge status={row.status} />
                    </td>
                    <td>
                      {row.opening_id ? (
                        <Link to={`/recruitment/openings/${row.opening_id}`}>
                          {t("recOpenOpening")}
                        </Link>
                      ) : null}
                      {row.can_cancel ? (
                        <Button onClick={() => withdraw.mutate(row.id)}>{t("recWithdraw")}</Button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
        {list.data ? (
          <Pager
            page={page}
            pageSize={list.data.page_size}
            count={list.data.count}
            onPage={setPage}
          />
        ) : null}
      </SectionCard>
      {asking ? <RequestDialog onClose={() => setAsking(false)} /> : null}
    </Page>
  );
}

// --- openings list -------------------------------------------------------------------------------

function NewOpeningDialog({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const [title, setTitle] = useState("");
  const [department, setDepartment] = useState("");
  const [office, setOffice] = useState("");
  const [missing, setMissing] = useState<Record<string, string>>({});
  const make = useMutation({
    mutationFn: () =>
      rapi<Opening>("recruitment/openings", "POST", {
        title,
        department_id: department,
        branch_id: office || null,
      }),
    onSuccess: (made) => navigate(`/recruitment/openings/${made.id}`),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const problems: Record<string, string> = {};
    if (!title.trim()) problems.title = t("needTitle");
    if (!department) problems.department = t("selectDepartment");
    setMissing(problems);
    if (Object.keys(problems).length === 0) make.mutate();
  };
  return (
    <Modal open title={t("recNewOpening")} onClose={onClose}>
      <form onSubmit={submit} noValidate className="form-grid">
        <ErrorBanner error={make.error} />
        <TextField
          label={t("recPositionTitle")}
          required
          value={title}
          autoFocus
          onChange={(e) => setTitle(e.target.value)}
          error={missing.title ?? fieldError(make.error, "title")}
        />
        <DepartmentSelect
          label={t("recDepartment")}
          required
          value={department}
          onChange={setDepartment}
          error={missing.department ?? fieldError(make.error, "department_id")}
        />
        <BranchSelect label={t("recOffice")} value={office} onChange={setOffice} clearable />
        <div className="dialog-actions">
          <Button onClick={onClose}>{t("cancel")}</Button>
          <Button kind="primary" type="submit" busy={make.isPending}>
            {t("create")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function OpeningsList() {
  const on = useRecruitOn("openings");
  const [page, setPage] = useQueryPage();
  const [status, setStatus] = useQueryState("status", "");
  const [adding, setAdding] = useState(false);
  const list = useQuery({
    enabled: on,
    queryKey: ["recruitment", "openings", { page, status }],
    queryFn: () => rapi<PageOf<Opening>>(`recruitment/openings${queryString({ page, status })}`),
  });
  if (!on) return <NotFound />;
  return (
    <Page
      title={t("recOpeningsTitle")}
      description={t("recOpeningsDescription")}
      actions={
        <Button kind="primary" icon={Plus} onClick={() => setAdding(true)}>
          {t("recNewOpening")}
        </Button>
      }
    >
      <FilterSelect
        label={t("status")}
        value={status}
        onChange={(event) => {
          setStatus(event.target.value);
          setPage(1);
        }}
        options={[
          { value: "", label: t("all") },
          ...["draft", "published", "closed"].map((value) => ({
            value,
            label: statusLabel(value),
          })),
        ]}
      />
      <SectionCard flush>
        {list.isLoading ? (
          <Loading />
        ) : list.error ? (
          <ErrorBanner error={list.error} />
        ) : list.data && list.data.results.length === 0 ? (
          <EmptyState icon={Briefcase} title={t("recNoOpenings")} />
        ) : (
          <TableWrap label={t("recOpeningsTitle")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t("recPositionTitle")}</th>
                  <th>{t("recDepartment")}</th>
                  <th>{t("recCandidatesCount")}</th>
                  <th>{t("recClosing")}</th>
                  <th>{t("status")}</th>
                </tr>
              </thead>
              <tbody>
                {list.data?.results.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <Link to={`/recruitment/openings/${row.id}`}>{row.title}</Link>
                      <div className="muted">
                        {row.branch?.name ?? ""} {typeLabel(row.employment_type)}
                      </div>
                    </td>
                    <td>{row.department.name}</td>
                    <td>{row.candidate_count}</td>
                    <td>{formatDate(row.closing_date)}</td>
                    <td>
                      <StatusBadge status={row.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
        {list.data ? (
          <Pager
            page={page}
            pageSize={list.data.page_size}
            count={list.data.count}
            onPage={setPage}
          />
        ) : null}
      </SectionCard>
      {adding ? <NewOpeningDialog onClose={() => setAdding(false)} /> : null}
    </Page>
  );
}
