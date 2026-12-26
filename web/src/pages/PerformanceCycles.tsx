import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, ClipboardCheck, Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { ConfirmDialog } from "../components/Dialog";
import { FormProblem, useFormGuard } from "../components/formFocus";
import { useToast } from "../components/Toast";
import {
  Button,
  ButtonLink,
  Checkbox,
  DetailList,
  EmptyState,
  ErrorBanner,
  FilterSelect,
  IconButton,
  Loading,
  Notice,
  Page,
  Pager,
  SectionCard,
  SelectField,
  StatusPill,
  Switch,
  TableWrap,
  TextField,
  fieldError,
} from "../components/ui";
import { useBranches, useDepartments } from "../data";
import { formatDate } from "../format";
import {
  cycleStatusLabel,
  queryString,
  rapi,
  statusLabel,
  usePerfOn,
  waitingLabel,
  type Cycle,
  type Page as PageOf,
  type ReviewRow,
} from "../performanceData";
import { useQueryPage, useQueryState } from "../queryState";
import { t } from "../strings";
import { ReviewerDialog } from "./PerformanceReview";
import { StatusBadge, reviewPath } from "./PerformanceLists";
import { NotFound } from "./Status";

const cycleTone = (status: string) =>
  status === "open" ? "success" : status === "draft" ? "warning" : "neutral";

const CycleBadge = ({ status }: { status: string }) => (
  <StatusPill tone={cycleTone(status)}>{cycleStatusLabel(status)}</StatusPill>
);

const range = (cycle: Cycle) =>
  `${formatDate(cycle.period_start)} – ${formatDate(cycle.period_end)}`;
const cyclesKey = ["performance", "cycles"] as const;

// --- list ----------------------------------------------------------------------------------------

export function CyclesList() {
  const on = usePerfOn();
  const [page, setPage] = useQueryPage();
  const [status, setStatus] = useQueryState("status", "");
  const list = useQuery({
    enabled: on,
    queryKey: [...cyclesKey, { page, status }],
    queryFn: () => rapi<PageOf<Cycle>>(`performance/cycles${queryString({ page, status })}`),
  });
  if (!on) return <NotFound />;
  return (
    <Page
      title={t("perfCyclesTitle")}
      description={t("perfCyclesDescription")}
      actions={
        <ButtonLink kind="primary" icon={Plus} to="/performance/cycles/new">
          {t("perfNewCycle")}
        </ButtonLink>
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
          ...["draft", "open", "closed"].map((value) => ({
            value,
            label: cycleStatusLabel(value),
          })),
        ]}
      />
      <SectionCard flush>
        {list.isLoading ? (
          <Loading />
        ) : list.error ? (
          <ErrorBanner error={list.error} />
        ) : list.data && list.data.results.length === 0 ? (
          <EmptyState icon={ClipboardCheck} title={t("perfNoCycles")} />
        ) : (
          <TableWrap label={t("perfCyclesTitle")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">{t("perfCycleName")}</th>
                  <th scope="col">{t("perfPeriod")}</th>
                  <th scope="col">{t("status")}</th>
                  <th scope="col" className="cell-num">
                    {t("perfReviewsCount")}
                  </th>
                  <th scope="col">{t("perfSelfDue")}</th>
                  <th scope="col">{t("perfManagerDue")}</th>
                </tr>
              </thead>
              <tbody>
                {list.data?.results.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <Link to={`/performance/cycles/${row.id}`}>{row.name}</Link>
                    </td>
                    <td>{range(row)}</td>
                    <td>
                      <CycleBadge status={row.status} />
                    </td>
                    <td className="cell-num">{row.review_count}</td>
                    <td>{formatDate(row.self_due)}</td>
                    <td>{formatDate(row.manager_due)}</td>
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
    </Page>
  );
}

// --- create and edit -----------------------------------------------------------------------------

const DEFAULT_COMPETENCIES = [
  "Job knowledge",
  "Quality of work",
  "Teamwork",
  "Communication",
  "Initiative",
];

type CompetencyDraft = { key: number; name: string; description: string };

let nextKey = 1;
const blank = (name = "", description = ""): CompetencyDraft => ({
  key: nextKey++,
  name,
  description,
});

function CycleFormBody({ cycle }: { cycle: Cycle | null }) {
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const guard = useFormGuard();
  const departments = useDepartments();
  const branches = useBranches();
  const locked = cycle?.status === "open";
  const [draft, setDraft] = useState({
    name: cycle?.name ?? "",
    period_start: cycle?.period_start ?? "",
    period_end: cycle?.period_end ?? "",
    self_due: cycle?.self_due ?? "",
    manager_due: cycle?.manager_due ?? "",
    signoff_due: cycle?.signoff_due ?? "",
    skip_level: cycle?.skip_level ?? false,
    scope: cycle?.scope ?? "all",
  });
  const [departmentIds, setDepartmentIds] = useState<string[]>(
    cycle?.departments.map((d) => d.id) ?? [],
  );
  const [branchIds, setBranchIds] = useState<string[]>(cycle?.branches.map((b) => b.id) ?? []);
  const [competencies, setCompetencies] = useState<CompetencyDraft[]>(
    cycle
      ? cycle.competencies.map((c) => blank(c.name, c.description))
      : DEFAULT_COMPETENCIES.map((name) => blank(name)),
  );
  const save = useMutation({
    mutationFn: () => {
      const dates = {
        self_due: draft.self_due,
        manager_due: draft.manager_due,
        signoff_due: draft.skip_level ? draft.signoff_due || null : null,
      };
      const body = locked
        ? dates
        : {
            name: draft.name.trim(),
            period_start: draft.period_start,
            period_end: draft.period_end,
            ...dates,
            skip_level: draft.skip_level,
            scope: draft.scope,
            department_ids: draft.scope === "selected" ? departmentIds : [],
            branch_ids: draft.scope === "selected" ? branchIds : [],
            competencies: competencies
              .filter((c) => c.name.trim())
              .map((c) => ({ name: c.name.trim(), description: c.description.trim() })),
          };
      return cycle
        ? rapi<Cycle>(`performance/cycles/${cycle.id}`, "PATCH", body)
        : rapi<Cycle>("performance/cycles", "POST", body);
    },
    onSuccess: async (made) => {
      await queryClient.invalidateQueries({ queryKey: cyclesKey });
      toast(t("perfCycleSaved"));
      navigate(`/performance/cycles/${made.id}`);
    },
  });
  const set = (patch: Partial<typeof draft>) => setDraft((old) => ({ ...old, ...patch }));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const ok = guard.check([
      [locked || draft.name.trim() !== "", t("perfNeedName")],
      [
        draft.self_due !== "" &&
          draft.manager_due !== "" &&
          (locked || (draft.period_start !== "" && draft.period_end !== "")),
        t("perfNeedDates"),
      ],
      [!draft.skip_level || draft.signoff_due !== "", t("perfNeedSignoffDate")],
      [
        locked || draft.scope === "all" || departmentIds.length + branchIds.length > 0,
        t("perfNeedScope"),
      ],
      [locked || competencies.some((c) => c.name.trim() !== ""), t("perfNeedCompetency")],
    ]);
    if (ok) save.mutate();
  };
  const toggle = (list: string[], setList: (ids: string[]) => void, id: string) =>
    setList(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  const move = (index: number, by: number) =>
    setCompetencies((rows) => {
      const to = index + by;
      if (to < 0 || to >= rows.length) return rows;
      const copy = [...rows];
      const [item] = copy.splice(index, 1);
      if (item) copy.splice(to, 0, item);
      return copy;
    });
  const server = save.error;
  return (
    <form
      onSubmit={submit}
      noValidate
      className="form-grid"
      aria-label={cycle ? t("perfEditCycle") : t("perfNewCycle")}
    >
      <ErrorBanner error={server} />
      <FormProblem problem={guard.problem} />
      {locked ? <Notice>{t("perfOpenLockedHint")}</Notice> : null}
      <SectionCard>
        <div className="form-grid">
          <TextField
            label={t("perfCycleName")}
            required
            maxLength={150}
            disabled={locked}
            value={draft.name}
            autoFocus={!locked}
            onChange={(e) => set({ name: e.target.value })}
            error={fieldError(server, "name")}
          />
          <TextField
            label={t("perfPeriodStart")}
            type="date"
            required
            disabled={locked}
            value={draft.period_start}
            onChange={(e) => set({ period_start: e.target.value })}
            error={fieldError(server, "period_start")}
          />
          <TextField
            label={t("perfPeriodEnd")}
            type="date"
            required
            disabled={locked}
            value={draft.period_end}
            onChange={(e) => set({ period_end: e.target.value })}
            error={fieldError(server, "period_end")}
          />
          <TextField
            label={t("perfSelfDue")}
            type="date"
            required
            value={draft.self_due}
            onChange={(e) => set({ self_due: e.target.value })}
            error={fieldError(server, "self_due")}
          />
          <TextField
            label={t("perfManagerDue")}
            type="date"
            required
            value={draft.manager_due}
            onChange={(e) => set({ manager_due: e.target.value })}
            error={fieldError(server, "manager_due")}
          />
          <Switch
            label={t("perfSkipLevel")}
            disabled={locked}
            checked={draft.skip_level}
            onChange={(e) => set({ skip_level: e.target.checked })}
          />
          {draft.skip_level ? (
            <TextField
              label={t("perfSignoffDue")}
              type="date"
              required
              value={draft.signoff_due}
              onChange={(e) => set({ signoff_due: e.target.value })}
              error={fieldError(server, "signoff_due")}
            />
          ) : null}
        </div>
      </SectionCard>
      {locked ? null : (
        <>
          <SectionCard title={t("perfScope")}>
            <div className="form-grid">
              <SelectField
                label={t("perfScope")}
                value={draft.scope}
                onChange={(e) => set({ scope: e.target.value as "all" | "selected" })}
                options={[
                  { value: "all", label: t("perfScopeAll") },
                  { value: "selected", label: t("perfScopeSelected") },
                ]}
                error={fieldError(server, "scope")}
              />
              {draft.scope === "selected" ? (
                <>
                  <fieldset className="field">
                    <legend>{t("perfScopeDepartments")}</legend>
                    {(departments.data ?? []).map((d) => (
                      <Checkbox
                        key={d.id}
                        label={d.name}
                        checked={departmentIds.includes(d.id)}
                        onChange={() => toggle(departmentIds, setDepartmentIds, d.id)}
                      />
                    ))}
                  </fieldset>
                  <fieldset className="field">
                    <legend>{t("perfScopeBranches")}</legend>
                    {(branches.data ?? []).map((b) => (
                      <Checkbox
                        key={b.id}
                        label={b.name}
                        checked={branchIds.includes(b.id)}
                        onChange={() => toggle(branchIds, setBranchIds, b.id)}
                      />
                    ))}
                  </fieldset>
                </>
              ) : null}
            </div>
          </SectionCard>
          <SectionCard title={t("perfCompetencies")}>
            <ul className="plain-list">
              {competencies.map((c, index) => (
                <li key={c.key} className="row-edit">
                  <TextField
                    label={t("perfCompetencyName")}
                    maxLength={100}
                    value={c.name}
                    onChange={(e) =>
                      setCompetencies((rows) =>
                        rows.map((r) => (r.key === c.key ? { ...r, name: e.target.value } : r)),
                      )
                    }
                    error={fieldError(server, "competencies")}
                  />
                  <TextField
                    label={t("perfCompetencyDescription")}
                    maxLength={300}
                    value={c.description}
                    onChange={(e) =>
                      setCompetencies((rows) =>
                        rows.map((r) =>
                          r.key === c.key ? { ...r, description: e.target.value } : r,
                        ),
                      )
                    }
                  />
                  <IconButton
                    icon={ArrowUp}
                    label={t("perfMoveUp", { name: c.name || String(index + 1) })}
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                  />
                  <IconButton
                    icon={ArrowDown}
                    label={t("perfMoveDown", { name: c.name || String(index + 1) })}
                    disabled={index === competencies.length - 1}
                    onClick={() => move(index, 1)}
                  />
                  <IconButton
                    icon={Trash2}
                    label={t("perfRemoveCompetency", { name: c.name || String(index + 1) })}
                    onClick={() => setCompetencies((rows) => rows.filter((r) => r.key !== c.key))}
                  />
                </li>
              ))}
            </ul>
            <Button icon={Plus} onClick={() => setCompetencies((rows) => [...rows, blank()])}>
              {t("perfAddCompetency")}
            </Button>
          </SectionCard>
        </>
      )}
      <div className="dialog-actions">
        <ButtonLink to={cycle ? `/performance/cycles/${cycle.id}` : "/performance/cycles"}>
          {t("cancel")}
        </ButtonLink>
        <Button kind="primary" type="submit" busy={save.isPending}>
          {t("save")}
        </Button>
      </div>
    </form>
  );
}

export function CycleForm() {
  const on = usePerfOn();
  const { id } = useParams();
  const cycle = useQuery({
    enabled: on && Boolean(id),
    queryKey: [...cyclesKey, id],
    queryFn: () => rapi<Cycle>(`performance/cycles/${id}`),
  });
  if (!on) return <NotFound />;
  if (id && cycle.isLoading) return <Loading />;
  if (id && !cycle.data) return <NotFound />;
  if (cycle.data?.status === "closed") return <NotFound />;
  return (
    <Page
      title={id ? t("perfEditCycle") : t("perfNewCycle")}
      back={{
        to: id ? `/performance/cycles/${id}` : "/performance/cycles",
        label: t("perfCyclesTitle"),
      }}
    >
      <CycleFormBody cycle={cycle.data ?? null} />
    </Page>
  );
}

// --- one cycle and its progress ------------------------------------------------------------------

const STATUS_ORDER = [
  "self_review",
  "manager_review",
  "signoff",
  "ready",
  "released",
  "acknowledged",
];

export function CycleDetail() {
  const on = usePerfOn();
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [page, setPage] = useQueryPage();
  const [status, setStatus] = useQueryState("status", "");
  const [needs, setNeeds] = useQueryState("needs", "");
  const [action, setAction] = useState<"open" | "close" | "release" | "delete" | null>(null);
  const [choosing, setChoosing] = useState<ReviewRow | null>(null);
  const [skipped, setSkipped] = useState(0);
  const cycle = useQuery({
    enabled: on && Boolean(id),
    queryKey: [...cyclesKey, id],
    queryFn: () => rapi<Cycle>(`performance/cycles/${id}`),
  });
  const reviews = useQuery({
    enabled: on && Boolean(id) && Boolean(cycle.data) && cycle.data?.status !== "draft",
    queryKey: ["performance", "cycle-reviews", id, { page, status, needs }],
    queryFn: () =>
      rapi<PageOf<ReviewRow>>(
        `performance/reviews${queryString({ cycle_id: id, page, status, needs_reviewer: needs === "1" })}`,
      ),
  });
  const done = async () => {
    await queryClient.invalidateQueries({ queryKey: ["performance"] });
    setAction(null);
  };
  const run = useMutation({
    mutationFn: async (kind: "open" | "close" | "release" | "delete") => {
      if (kind === "delete") return rapi(`performance/cycles/${id}`, "DELETE");
      return rapi<{ created?: number; skipped?: unknown[]; released?: number }>(
        `performance/cycles/${id}/${kind}`,
        "POST",
      );
    },
    onSuccess: async (result, kind) => {
      await done();
      if (kind === "delete") {
        toast(t("perfCycleDeleted"));
        navigate("/performance/cycles");
        return;
      }
      const data = (result ?? {}) as { created?: number; skipped?: unknown[]; released?: number };
      if (kind === "open") {
        setSkipped(data.skipped?.length ?? 0);
        toast(t("perfOpened", { created: data.created ?? 0 }));
      } else if (kind === "close") toast(t("perfClosed"));
      else toast(t("perfReleasedCount", { count: data.released ?? 0 }));
    },
  });
  if (!on) return <NotFound />;
  if (cycle.isLoading) return <Loading />;
  const data = cycle.data;
  if (!data) return <NotFound />;
  const texts = {
    open: ["perfOpenTitle", "perfOpenBody", "perfOpenCycle"],
    close: ["perfCloseTitle", "perfCloseBody", "perfCloseCycle"],
    release: ["perfReleaseAllTitle", "perfReleaseAllBody", "perfReleaseAll"],
    delete: ["perfDeleteTitle", "perfDeleteBody", "perfDeleteCycle"],
  } as const;
  const picked = action ? texts[action] : null;
  return (
    <Page
      title={data.name}
      back={{ to: "/performance/cycles", label: t("perfCyclesTitle") }}
      actions={
        <>
          {data.status !== "closed" ? (
            <ButtonLink to={`/performance/cycles/${data.id}/edit`}>{t("edit")}</ButtonLink>
          ) : null}
          {data.status === "draft" ? (
            <>
              <Button kind="danger" onClick={() => setAction("delete")}>
                {t("perfDeleteCycle")}
              </Button>
              <Button kind="primary" onClick={() => setAction("open")}>
                {t("perfOpenCycle")}
              </Button>
            </>
          ) : null}
          {data.status === "open" ? (
            <>
              <Button onClick={() => setAction("release")}>{t("perfReleaseAll")}</Button>
              <Button onClick={() => setAction("close")}>{t("perfCloseCycle")}</Button>
            </>
          ) : null}
        </>
      }
    >
      <ErrorBanner error={run.error} />
      {skipped > 0 ? <Notice>{t("perfSkipped", { count: skipped })}</Notice> : null}
      <SectionCard title={t("perfCycleDetail")}>
        <DetailList
          rows={[
            { label: t("status"), value: <CycleBadge status={data.status} /> },
            { label: t("perfPeriod"), value: range(data) },
            { label: t("perfSelfDue"), value: formatDate(data.self_due) },
            { label: t("perfManagerDue"), value: formatDate(data.manager_due) },
            {
              label: t("perfSignoffBy"),
              value: data.skip_level
                ? `${t("perfSkipLevelOn")} · ${formatDate(data.signoff_due)}`
                : t("perfSkipLevelOff"),
            },
            {
              label: t("perfScope"),
              value:
                data.scope === "all"
                  ? t("perfScopeAll")
                  : [...data.departments, ...data.branches].map((r) => r.name).join(", "),
            },
            {
              label: t("perfCompetencies"),
              value: data.competencies.map((c) => c.name).join(", "),
            },
          ]}
        />
      </SectionCard>
      {data.status !== "draft" ? (
        <>
          <SectionCard title={t("perfProgress")} flush>
            <TableWrap label={t("perfProgress")}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">{t("status")}</th>
                    <th scope="col" className="cell-num">
                      {t("perfPeople")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {STATUS_ORDER.map((key) => (
                    <tr key={key}>
                      <td>{statusLabel(key)}</td>
                      <td className="cell-num">{data.progress[key] ?? 0}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          </SectionCard>
          <div className="toolbar">
            <FilterSelect
              label={t("status")}
              value={status}
              onChange={(event) => {
                setStatus(event.target.value);
                setPage(1);
              }}
              options={[
                { value: "", label: t("all") },
                ...STATUS_ORDER.map((value) => ({ value, label: statusLabel(value) })),
              ]}
            />
            <FilterSelect
              label={t("perfNeedsReviewer")}
              value={needs}
              onChange={(event) => {
                setNeeds(event.target.value);
                setPage(1);
              }}
              options={[
                { value: "", label: t("all") },
                { value: "1", label: t("perfOnlyNoManager") },
              ]}
            />
          </div>
          <SectionCard title={t("perfProgressTable")} flush>
            {reviews.isLoading ? (
              <Loading />
            ) : reviews.error ? (
              <ErrorBanner error={reviews.error} />
            ) : reviews.data && reviews.data.results.length === 0 ? (
              <EmptyState icon={ClipboardCheck} title={t("perfNoReviewsYet")} />
            ) : (
              <TableWrap label={t("perfProgressTable")}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th scope="col">{t("perfEmployee")}</th>
                      <th scope="col">{t("perfManager")}</th>
                      {data.skip_level ? <th scope="col">{t("perfSignoffBy")}</th> : null}
                      <th scope="col">{t("status")}</th>
                      <th scope="col">{t("perfWaitingOn")}</th>
                      <th scope="col">{t("perfDue")}</th>
                      <th scope="col">{t("actions")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reviews.data?.results.map((row) => (
                      <tr key={row.id}>
                        <td>
                          {row.employee.name}
                          <div className="muted">
                            {[row.employee.job_title, row.employee.department]
                              .filter(Boolean)
                              .join(" · ")}
                          </div>
                        </td>
                        <td>{row.manager?.name ?? t("perfNoManager")}</td>
                        {data.skip_level ? <td>{row.signoff?.name ?? "—"}</td> : null}
                        <td>
                          <StatusBadge status={row.status} />
                        </td>
                        <td>
                          {row.waiting_on
                            ? (row.waiting_on.person?.name ?? waitingLabel(row.waiting_on.role))
                            : "—"}
                        </td>
                        <td>{formatDate(row.due)}</td>
                        <td>
                          <div className="button-row">
                            <Link to={reviewPath(row)}>
                              {t("perfOpenReview")}
                              <span className="sr-only"> {row.employee.name}</span>
                            </Link>
                            {data.status === "open" &&
                            ["self_review", "manager_review", "signoff"].includes(row.status) ? (
                              <Button onClick={() => setChoosing(row)}>
                                {row.needs_reviewer ? t("perfChooseReviewer") : t("perfReviewer")}
                                <span className="sr-only"> {row.employee.name}</span>
                              </Button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            )}
            {reviews.data ? (
              <Pager
                page={page}
                pageSize={reviews.data.page_size}
                count={reviews.data.count}
                onPage={setPage}
              />
            ) : null}
          </SectionCard>
        </>
      ) : null}
      {choosing ? (
        <ReviewerDialog
          review={choosing}
          skipLevel={data.skip_level}
          onClose={() => setChoosing(null)}
        />
      ) : null}
      {picked ? (
        <ConfirmDialog
          open
          title={t(picked[0])}
          body={t(picked[1])}
          confirmLabel={t(picked[2])}
          danger={action === "delete"}
          busy={run.isPending}
          error={<ErrorBanner error={run.error} />}
          onConfirm={() => action && run.mutate(action)}
          onCancel={() => setAction(null)}
        />
      ) : null}
    </Page>
  );
}
