import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ClipboardCheck } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useParams } from "react-router";

import { ConfirmDialog, Modal } from "../components/Dialog";
import { Combobox } from "../components/Combobox";
import { TextArea } from "../components/LeaveBits";
import { useToast } from "../components/Toast";
import {
  Button,
  DetailList,
  EmptyState,
  ErrorBanner,
  Loading,
  Notice,
  Page,
  SectionCard,
  StatusPill,
  TableWrap,
  TextField,
  fieldError,
} from "../components/ui";
import { FormProblem, useFormGuard } from "../components/formFocus";
import { useAllEmployees } from "../data";
import { formatDate, formatDateTime } from "../format";
import { can } from "../permissions";
import {
  MANAGE,
  incrementStatusLabel,
  ratingLabel,
  rapi,
  stepLabel,
  usePerfOn,
  waitingLabel,
  type Draft,
  type Increment,
  type RatingLine,
  type ReviewDetail,
  type ReviewRow,
  type ScaleStep,
  type Step,
  type Submission,
} from "../performanceData";
import { useSession } from "../session";
import { t } from "../strings";
import { StatusBadge } from "./PerformanceLists";
import { NotFound } from "./Status";

const reviewKey = (id: string | undefined) => ["performance", "review", id] as const;

// --- reading a submitted step --------------------------------------------------------------------

function SubmissionView({ row, review }: { row: Submission; review: ReviewDetail }) {
  const title = t("perfSubmittedBy", { step: stepLabel(row.step), name: row.author_name });
  const hasRatings = row.ratings.length > 0;
  return (
    <SectionCard
      title={title}
      description={t("perfSubmittedOn", { date: formatDateTime(row.submitted_at) })}
    >
      {hasRatings ? (
        <TableWrap label={title}>
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">{t("perfCompetency")}</th>
                <th scope="col" className="cell-num">
                  {t("perfRating")}
                </th>
                <th scope="col">{t("perfComment")}</th>
              </tr>
            </thead>
            <tbody>
              {row.ratings.map((line) => (
                <tr key={line.competency_id}>
                  <td>{line.name}</td>
                  <td className="cell-num">{ratingLabel(review.scale, line.rating)}</td>
                  <td>{line.comment || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      ) : null}
      <DetailList
        rows={[
          ...(row.overall_rating !== null
            ? [{ label: t("perfOverall"), value: ratingLabel(review.scale, row.overall_rating) }]
            : []),
          ...(row.step === "self" || row.step === "manager" || row.step === "signoff"
            ? [{ label: t("perfComments"), value: row.comments }]
            : []),
          ...(row.step === "self" ? [{ label: t("perfGoals"), value: row.goals }] : []),
          ...(row.step === "acknowledge"
            ? [
                {
                  label: t("perfAgreed"),
                  value:
                    row.agree === null
                      ? ""
                      : row.agree
                        ? t("perfAgreeYesRead")
                        : t("perfAgreeNoRead"),
                },
                { label: t("perfComments"), value: row.comments },
              ]
            : []),
        ]}
      />
    </SectionCard>
  );
}

// --- writing a step ------------------------------------------------------------------------------

/** One competency: a group of five radios (1 to 5) and a note. */
function RatingGroup({
  name,
  legend,
  value,
  scale,
  error,
  onChange,
}: {
  name: string;
  legend: string;
  value: number | null;
  scale: ScaleStep[];
  error?: string;
  onChange: (value: number) => void;
}) {
  return (
    <fieldset className="segmented perf-rating" data-invalid={error ? "true" : undefined}>
      <legend className="sr-only">{t("perfRatingLabel", { competency: legend })}</legend>
      {scale.map((step) => (
        <label key={step.value} className="segmented-option" title={step.label}>
          <input
            type="radio"
            name={name}
            value={step.value}
            aria-label={`${step.value} ${step.label}`}
            checked={value === step.value}
            onChange={() => onChange(step.value)}
          />
          <span>{step.value}</span>
        </label>
      ))}
    </fieldset>
  );
}

type FormState = {
  ratings: Record<string, { rating: number | null; comment: string }>;
  overall: number | null;
  comments: string;
  goals: string;
  agree: boolean | null;
};

function initial(review: ReviewDetail, draft: Draft | null | undefined): FormState {
  const ratings: FormState["ratings"] = {};
  for (const c of review.competencies) {
    const found = draft?.ratings?.find((r: RatingLine) => r.competency_id === c.id);
    ratings[c.id] = { rating: found?.rating ?? null, comment: found?.comment ?? "" };
  }
  return {
    ratings,
    overall: draft?.overall_rating ?? null,
    comments: draft?.comments ?? "",
    goals: draft?.goals ?? "",
    agree: draft?.agree ?? null,
  };
}

const SUBMIT_LABEL: Record<
  Step,
  "perfSubmitSelf" | "perfSubmitManager" | "perfSubmitSignoff" | "perfSubmitAcknowledge"
> = {
  self: "perfSubmitSelf",
  manager: "perfSubmitManager",
  signoff: "perfSubmitSignoff",
  acknowledge: "perfSubmitAcknowledge",
};

function StepForm({ review, step }: { review: ReviewDetail; step: Step }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const guard = useFormGuard();
  const [state, setState] = useState(() => initial(review, review.drafts[step]));
  const [confirming, setConfirming] = useState(false);
  const rated = step === "self" || step === "manager";
  const body = () => ({
    ...(rated
      ? {
          ratings: review.competencies.map((c) => ({
            competency_id: c.id,
            rating: state.ratings[c.id]?.rating ?? null,
            comment: state.ratings[c.id]?.comment ?? "",
          })),
        }
      : {}),
    ...(step === "manager" ? { overall_rating: state.overall } : {}),
    ...(step === "self" ? { goals: state.goals } : {}),
    ...(step === "acknowledge" ? { agree: state.agree } : {}),
    comments: state.comments,
  });
  const path = `performance/reviews/${review.id}/steps/${step}`;
  const refresh = async (data: ReviewDetail) => {
    queryClient.setQueryData(reviewKey(review.id), data);
    await queryClient.invalidateQueries({ queryKey: ["performance"] });
  };
  const save = useMutation({
    mutationFn: () => rapi<ReviewDetail>(path, "PUT", body()),
    onSuccess: async (data) => {
      await refresh(data);
      toast(t("perfDraftSaved"));
    },
  });
  const send = useMutation({
    mutationFn: () => rapi<ReviewDetail>(path, "POST", body()),
    onSuccess: async (data) => {
      setConfirming(false);
      await refresh(data);
      toast(t("perfSubmitted"));
    },
  });
  const [missing, setMissing] = useState<string | null>(null);
  const ask = (event: FormEvent) => {
    event.preventDefault();
    if (rated) {
      const gap = review.competencies.find((c) => state.ratings[c.id]?.rating == null);
      if (gap) {
        setMissing(gap.id);
        guard.check([[false, t("perfNeedRating", { competency: gap.name })]]);
        return;
      }
    }
    setMissing(null);
    const ok = guard.check([
      [step !== "manager" || state.overall !== null, t("perfNeedOverall")],
      [step !== "acknowledge" || state.agree !== null, t("perfNeedAgree")],
    ]);
    if (ok) setConfirming(true);
  };
  const server = save.error ?? send.error;
  const set = (patch: Partial<FormState>) => setState((old) => ({ ...old, ...patch }));
  const commentLabel =
    step === "signoff"
      ? t("perfSignoffComments")
      : step === "acknowledge"
        ? t("perfAcknowledgeComments")
        : t("perfWriteComments");
  return (
    <SectionCard title={t("perfYourTurn", { step: stepLabel(step) })}>
      <form onSubmit={ask} noValidate className="form-grid" aria-label={stepLabel(step)}>
        <ErrorBanner error={server} />
        <FormProblem problem={guard.problem} />
        {rated ? (
          <p className="muted">
            {t("perfScale", {
              low: review.scale[0]?.label ?? "",
              high: review.scale[review.scale.length - 1]?.label ?? "",
            })}
          </p>
        ) : null}
        {rated
          ? review.competencies.map((c, index) => {
              const line = state.ratings[c.id];
              return (
                <div key={c.id} className="perf-competency">
                  <div className="perf-competency-name">
                    <strong>{c.name}</strong>
                    {c.description ? <span className="muted"> {c.description}</span> : null}
                  </div>
                  <RatingGroup
                    name={`rating-${step}-${c.id}`}
                    legend={c.name}
                    value={line?.rating ?? null}
                    scale={review.scale}
                    error={
                      missing === c.id
                        ? t("perfNeedRating", { competency: c.name })
                        : fieldError(server, `ratings.${index}.rating`)
                    }
                    onChange={(rating) =>
                      set({
                        ratings: {
                          ...state.ratings,
                          [c.id]: { rating, comment: line?.comment ?? "" },
                        },
                      })
                    }
                  />
                  <TextArea
                    label={`${c.name}: ${t("perfComment")}`}
                    value={line?.comment ?? ""}
                    onChange={(e) =>
                      set({
                        ratings: {
                          ...state.ratings,
                          [c.id]: { rating: line?.rating ?? null, comment: e.target.value },
                        },
                      })
                    }
                  />
                </div>
              );
            })
          : null}
        {step === "manager" ? (
          <div className="perf-competency">
            <strong>{t("perfOverall")}</strong>
            <RatingGroup
              name="rating-overall"
              legend={t("perfOverall")}
              value={state.overall}
              scale={review.scale}
              error={fieldError(server, "overall_rating")}
              onChange={(overall) => set({ overall })}
            />
          </div>
        ) : null}
        {step === "acknowledge" ? (
          <fieldset className="field">
            <legend>{t("perfAgree")}</legend>
            <label className="checkbox">
              <input
                type="radio"
                name="agree"
                checked={state.agree === true}
                onChange={() => set({ agree: true })}
              />
              {t("perfAgreeYes")}
            </label>
            <label className="checkbox">
              <input
                type="radio"
                name="agree"
                checked={state.agree === false}
                onChange={() => set({ agree: false })}
              />
              {t("perfAgreeNo")}
            </label>
          </fieldset>
        ) : null}
        <TextArea
          label={commentLabel}
          value={state.comments}
          onChange={(e) => set({ comments: e.target.value })}
          error={fieldError(server, "comments")}
        />
        {step === "self" ? (
          <TextArea
            label={t("perfGoals")}
            value={state.goals}
            onChange={(e) => set({ goals: e.target.value })}
            error={fieldError(server, "goals")}
          />
        ) : null}
        <div className="dialog-actions">
          <Button busy={save.isPending} onClick={() => save.mutate()}>
            {t("perfSaveDraft")}
          </Button>
          <Button kind="primary" type="submit" busy={send.isPending}>
            {t(SUBMIT_LABEL[step])}
          </Button>
        </div>
      </form>
      <ConfirmDialog
        open={confirming}
        title={t("perfConfirmTitle")}
        body={t("perfConfirmBody")}
        confirmLabel={t("perfSubmit")}
        busy={send.isPending}
        error={<ErrorBanner error={send.error} />}
        onConfirm={() => send.mutate()}
        onCancel={() => setConfirming(false)}
      />
    </SectionCard>
  );
}

// --- HR: choose a reviewer -----------------------------------------------------------------------

export function ReviewerDialog({
  review,
  skipLevel,
  onClose,
}: {
  review: Pick<ReviewRow, "id" | "employee" | "manager" | "signoff">;
  skipLevel: boolean;
  onClose: () => void;
}) {
  const { me } = useSession();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [manager, setManager] = useState(review.manager?.id ?? "");
  const [signoff, setSignoff] = useState(review.signoff?.id ?? "");
  const [missing, setMissing] = useState("");
  const reviewers = useQuery({
    queryKey: ["performance", "reviewers"],
    queryFn: () => rapi<{ results: { id: string; name: string }[] }>("performance/reviewers"),
  });
  const everyone = useAllEmployees(can(me, "people.employee.view"));
  const seen = new Map<string, { value: string; label: string }>();
  for (const r of reviewers.data?.results ?? []) seen.set(r.id, { value: r.id, label: r.name });
  for (const e of everyone.data?.rows ?? [])
    if (!seen.has(e.id))
      seen.set(e.id, { value: e.id, label: `${e.full_name} (${e.employee_code})` });
  const options = [...seen.values()].filter((o) => o.value !== review.employee.id);
  const save = useMutation({
    mutationFn: () =>
      rapi(`performance/reviews/${review.id}/reviewer`, "POST", {
        manager_id: manager,
        ...(skipLevel ? { signoff_id: signoff || null } : {}),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["performance"] });
      toast(t("perfReviewerSaved"));
      onClose();
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!manager) {
      setMissing(t("perfChooseReviewer"));
      return;
    }
    setMissing("");
    save.mutate();
  };
  return (
    <Modal
      open
      title={t("perfChooseReviewerFor", { name: review.employee.name })}
      onClose={onClose}
    >
      <form onSubmit={submit} noValidate className="form-grid">
        <ErrorBanner error={save.error} />
        <Combobox
          label={t("perfReviewerManager")}
          options={options}
          value={manager}
          selected={
            review.manager ? { value: review.manager.id, label: review.manager.name } : null
          }
          onChange={setManager}
          placeholder={t("perfChooseReviewer")}
          error={missing || fieldError(save.error, "manager_id")}
          hint={t("perfReviewerHint")}
        />
        {skipLevel ? (
          <Combobox
            label={t("perfReviewerSignoff")}
            options={options}
            value={signoff}
            selected={
              review.signoff ? { value: review.signoff.id, label: review.signoff.name } : null
            }
            onChange={setSignoff}
            clearable
            placeholder={t("perfNone")}
            error={fieldError(save.error, "signoff_id")}
          />
        ) : null}
        <div className="dialog-actions">
          <Button onClick={onClose}>{t("cancel")}</Button>
          <Button kind="primary" type="submit" busy={save.isPending}>
            {t("save")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

// --- HR: increment proposal ----------------------------------------------------------------------

function IncrementPanel({ review }: { review: ReviewDetail }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const guard = useFormGuard();
  const [kind, setKind] = useState<"percent" | "amount">("percent");
  const [value, setValue] = useState("");
  const [from, setFrom] = useState("");
  const [reason, setReason] = useState("");
  const list = useQuery({
    queryKey: ["performance", "increments", review.id],
    queryFn: () => rapi<{ results: Increment[] }>(`performance/reviews/${review.id}/increments`),
  });
  const propose = useMutation({
    mutationFn: () =>
      rapi(`performance/reviews/${review.id}/increments`, "POST", {
        ...(kind === "percent" ? { percent: value.trim() } : { new_basic: value.trim() }),
        effective_from: from,
        reason: reason.trim(),
      }),
    onSuccess: async () => {
      setValue("");
      setReason("");
      await queryClient.invalidateQueries({ queryKey: ["performance", "increments", review.id] });
      toast(t("perfProposed"));
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const number = Number(value);
    const ok = guard.check([
      [value.trim() !== "" && Number.isFinite(number) && number > 0, t("perfNeedAmount")],
      [kind !== "percent" || number <= 100, t("perfNeedPercent")],
      [from !== "", t("perfNeedDate")],
      [reason.trim() !== "", t("perfNeedReason")],
    ]);
    if (ok) propose.mutate();
  };
  const rows = list.data?.results ?? [];
  return (
    <SectionCard title={t("perfIncrement")} description={t("perfIncrementHint")}>
      <form onSubmit={submit} noValidate className="form-grid" aria-label={t("perfIncrement")}>
        <ErrorBanner error={propose.error} />
        <FormProblem problem={guard.problem} />
        <fieldset className="field">
          <legend>{t("perfIncrementKind")}</legend>
          <label className="checkbox">
            <input
              type="radio"
              name="increment-kind"
              checked={kind === "percent"}
              onChange={() => setKind("percent")}
            />
            {t("perfIncrementPercent")}
          </label>
          <label className="checkbox">
            <input
              type="radio"
              name="increment-kind"
              checked={kind === "amount"}
              onChange={() => setKind("amount")}
            />
            {t("perfIncrementAmount")}
          </label>
        </fieldset>
        <TextField
          label={kind === "percent" ? t("perfPercent") : t("perfNewBasic")}
          type="number"
          inputMode="decimal"
          min={0}
          step="0.01"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          error={fieldError(propose.error, kind === "percent" ? "percent" : "new_basic")}
        />
        <TextField
          label={t("perfEffectiveFrom")}
          type="date"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
          error={fieldError(propose.error, "effective_from")}
        />
        <TextField
          label={t("perfReason")}
          maxLength={300}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          error={fieldError(propose.error, "reason")}
        />
        <div className="dialog-actions">
          <Button kind="primary" type="submit" busy={propose.isPending}>
            {t("perfPropose")}
          </Button>
        </div>
      </form>
      <h3 className="card-title">{t("perfProposals")}</h3>
      {list.isLoading ? (
        <Loading />
      ) : rows.length === 0 ? (
        <p className="muted">{t("perfNoProposals")}</p>
      ) : (
        <TableWrap label={t("perfProposals")}>
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col" className="cell-num">
                  {t("perfIncrement")}
                </th>
                <th scope="col">{t("perfEffectiveFrom")}</th>
                <th scope="col">{t("perfReason")}</th>
                <th scope="col">{t("perfProposedBy")}</th>
                <th scope="col">{t("status")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td className="cell-num">{row.percent ? `${row.percent}%` : row.new_basic}</td>
                  <td>{formatDate(row.effective_from)}</td>
                  <td>{row.reason}</td>
                  <td>{row.proposed_by}</td>
                  <td>
                    <StatusPill
                      tone={
                        row.status === "approved"
                          ? "success"
                          : row.status === "rejected"
                            ? "danger"
                            : "warning"
                      }
                    >
                      {incrementStatusLabel(row.status)}
                    </StatusPill>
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

// --- the page ------------------------------------------------------------------------------------

export function ReviewPage() {
  const on = usePerfOn();
  const { id } = useParams();
  const { me } = useSession();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [choosing, setChoosing] = useState(false);
  const [releasing, setReleasing] = useState(false);
  const review = useQuery({
    enabled: on && Boolean(id),
    queryKey: reviewKey(id),
    queryFn: () => rapi<ReviewDetail>(`performance/reviews/${id}`),
  });
  const release = useMutation({
    mutationFn: () => rapi<ReviewDetail>(`performance/reviews/${id}/release`, "POST"),
    onSuccess: async (data) => {
      queryClient.setQueryData(reviewKey(id), data);
      await queryClient.invalidateQueries({ queryKey: ["performance"] });
      setReleasing(false);
      toast(t("perfReleased"));
    },
  });
  if (!on) return <NotFound />;
  if (review.isLoading) return <Loading />;
  const data = review.data;
  if (!data) {
    return review.error ? <NotFound /> : null;
  }
  const own = data.my_roles.includes("employee");
  const back = own
    ? { to: "/performance", label: t("perfBackMine") }
    : data.my_roles.includes("manager") || data.my_roles.includes("signoff")
      ? { to: "/performance/team", label: t("perfBackTeam") }
      : can(me, MANAGE)
        ? { to: `/performance/cycles/${data.cycle.id}`, label: t("perfBackCycle") }
        : { to: "/performance/team", label: t("perfBackTeam") };
  const managerHidden =
    own &&
    !["released", "acknowledged"].includes(data.status) &&
    !data.submitted_steps.includes("manager");
  const writing = data.can.write_step;
  return (
    <Page title={t("perfReviewTitle", { name: data.employee.name })} back={back}>
      <SectionCard title={t("perfSummary")}>
        <DetailList
          rows={[
            { label: t("perfCycle"), value: data.cycle.name },
            {
              label: t("perfPeriod"),
              value: `${formatDate(data.cycle.period_start)} – ${formatDate(data.cycle.period_end)}`,
            },
            {
              label: t("perfEmployee"),
              value: [data.employee.job_title, data.employee.department]
                .filter(Boolean)
                .join(" · "),
            },
            { label: t("status"), value: <StatusBadge status={data.status} /> },
            {
              label: t("perfWaitingOn"),
              value: data.waiting_on
                ? (data.waiting_on.person?.name ?? waitingLabel(data.waiting_on.role))
                : "",
            },
            { label: t("perfManager"), value: data.manager?.name ?? t("perfNoManager") },
            ...(data.cycle.skip_level
              ? [{ label: t("perfSignoffBy"), value: data.signoff?.name ?? "" }]
              : []),
            { label: t("perfDue"), value: data.due ? formatDate(data.due) : "" },
          ]}
        />
        {data.can.set_reviewer || data.can.release ? (
          <div className="button-row">
            {data.can.set_reviewer ? (
              <Button onClick={() => setChoosing(true)}>{t("perfReviewer")}</Button>
            ) : null}
            {data.can.release ? (
              <Button kind="primary" onClick={() => setReleasing(true)}>
                {t("perfRelease")}
              </Button>
            ) : null}
          </div>
        ) : null}
      </SectionCard>
      {!data.content_visible ? <Notice>{t("perfContentHidden")}</Notice> : null}
      {managerHidden ? <Notice>{t("perfManagerHidden")}</Notice> : null}
      {data.submissions.map((row) => (
        <SubmissionView key={row.step} row={row} review={data} />
      ))}
      {data.content_visible && data.submissions.length === 0 && writing.length === 0 ? (
        <EmptyState icon={ClipboardCheck} title={t("perfNotSubmittedYet")} />
      ) : null}
      {writing.map((step) => (
        <StepForm key={`${data.id}-${step}`} review={data} step={step} />
      ))}
      {data.can.propose_increment ? <IncrementPanel review={data} /> : null}
      {choosing ? (
        <ReviewerDialog
          review={data}
          skipLevel={data.cycle.skip_level}
          onClose={() => setChoosing(false)}
        />
      ) : null}
      <ConfirmDialog
        open={releasing}
        title={t("perfReleaseTitle")}
        body={t("perfReleaseBody")}
        confirmLabel={t("perfRelease")}
        busy={release.isPending}
        error={<ErrorBanner error={release.error} />}
        onConfirm={() => release.mutate()}
        onCancel={() => setReleasing(false)}
      />
    </Page>
  );
}
