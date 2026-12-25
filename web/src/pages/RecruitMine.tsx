import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, ClipboardCheck, Plus, Trash2, Users } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link } from "react-router";

import { ApiError } from "../api";
import { Modal } from "../components/Dialog";
import { TextArea } from "../components/LeaveBits";
import { useToast } from "../components/Toast";
import {
  Button,
  EmptyState,
  ErrorBanner,
  FilterSelect,
  IconButton,
  Loading,
  Page,
  Pager,
  SearchField,
  SectionCard,
  TableWrap,
  TextField,
  fieldError,
} from "../components/ui";
import { formatDate, formatDateTime } from "../format";
import { useQueryPage, useQueryState } from "../queryState";
import {
  queryString,
  rapi,
  useRecruitOn,
  type Candidate,
  type Interview,
  type Page as PageOf,
  type RecruitSettings,
} from "../recruitData";
import { t } from "../strings";
import { ScorecardList } from "./RecruitCandidate";
import { NotFound } from "./Status";

// --- all the candidates a person may see ---------------------------------------------------------

export function CandidatesList() {
  const on = useRecruitOn("candidates");
  const [page, setPage] = useQueryPage();
  const [q, setQ] = useQueryState("q", "");
  const [state, setState] = useQueryState("state", "");
  const list = useQuery({
    enabled: on,
    queryKey: ["recruitment", "candidates", { page, q, state }],
    queryFn: () =>
      rapi<PageOf<Candidate>>(`recruitment/candidates${queryString({ page, q, state })}`),
  });
  if (!on) return <NotFound />;
  return (
    <Page title={t("recCandidatesTitle")}>
      <div className="toolbar">
        <SearchField
          label={t("recSearchCandidates")}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPage(1);
          }}
        />
        <FilterSelect
          label={t("recStage")}
          value={state}
          onChange={(e) => {
            setState(e.target.value);
            setPage(1);
          }}
          options={[
            { value: "", label: t("all") },
            { value: "active", label: t("active") },
            { value: "rejected", label: t("recStatus.rejected") },
            { value: "hired", label: t("recHired", { name: "" }).trim().replace(/\.$/, "") },
          ]}
        />
      </div>
      <SectionCard flush>
        {list.isLoading ? (
          <Loading />
        ) : list.error ? (
          <ErrorBanner error={list.error} />
        ) : list.data && list.data.results.length === 0 ? (
          <EmptyState icon={Users} title={t("recNoCandidates")} />
        ) : (
          <TableWrap label={t("recCandidatesTitle")}>
            <table className="table">
              <thead>
                <tr>
                  <th>{t("recCandidateName")}</th>
                  <th>{t("recPositionTitle")}</th>
                  <th>{t("recStage")}</th>
                  <th>{t("recAppliedOn")}</th>
                </tr>
              </thead>
              <tbody>
                {list.data?.results.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <Link to={`/recruitment/candidates/${row.id}`}>
                        {row.name || t("recAnonymous")}
                      </Link>
                      {row.email ? <div className="muted">{row.email}</div> : null}
                    </td>
                    <td>{row.opening.title}</td>
                    <td>{row.stage.name}</td>
                    <td>{formatDate(row.created_at)}</td>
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

// --- the interviewer's own interviews and scorecards ---------------------------------------------

function ScorecardDialog({ interview, onClose }: { interview: Interview; onClose: () => void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const mine = interview.scorecards.find((card) => card.mine);
  const locked = Boolean(mine?.submitted_at);
  const [ratings, setRatings] = useState<Record<string, number>>(mine?.ratings ?? {});
  const [recommendation, setRecommendation] = useState(mine?.recommendation ?? "");
  const [note, setNote] = useState(mine?.note ?? "");
  const [missing, setMissing] = useState("");
  const save = useMutation({
    mutationFn: (submit: boolean) =>
      rapi<Interview>(`recruitment/interviews/${interview.id}/scorecard`, "PUT", {
        ratings,
        recommendation,
        note,
        submit,
      }),
    onSuccess: async (_data, submit) => {
      await queryClient.invalidateQueries({ queryKey: ["recruitment"] });
      toast(submit ? t("recScorecardSubmitted") : t("recScorecardSaved"));
      onClose();
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const nativeEvent = event.nativeEvent as SubmitEvent;
    const draft = (nativeEvent.submitter as HTMLButtonElement | null)?.value === "draft";
    if (!draft && interview.criteria.some((c) => !ratings[c])) {
      return setMissing(t("recMissingRatings"));
    }
    if (!draft && !recommendation) return setMissing(t("recMissingRecommendation"));
    setMissing("");
    save.mutate(!draft);
  };
  const others = interview.scorecards.filter((card) => !card.mine);
  return (
    <Modal open wide title={`${t("recScorecard")}: ${interview.candidate.name}`} onClose={onClose}>
      <form onSubmit={submit} noValidate className="form-grid">
        <ErrorBanner error={save.error} />
        {missing ? (
          <p role="alert" className="field-error">
            {missing}
          </p>
        ) : null}
        {locked ? <p className="muted">{t("recScorecardLocked")}</p> : null}
        {interview.criteria.map((criterion) => (
          <fieldset key={criterion} className="field rating">
            <legend>{t("recRatingFor", { criterion })}</legend>
            <div className="segmented">
              {[1, 2, 3, 4, 5].map((value) => (
                <label key={value} className="segmented-option">
                  <input
                    type="radio"
                    name={`rating-${criterion}`}
                    value={value}
                    disabled={locked}
                    checked={ratings[criterion] === value}
                    onChange={() => setRatings({ ...ratings, [criterion]: value })}
                  />
                  <span>{value}</span>
                </label>
              ))}
            </div>
          </fieldset>
        ))}
        <fieldset className="field">
          <legend>{t("recRecommendation")}</legend>
          <div className="segmented">
            {["hire", "maybe", "no"].map((value) => (
              <label key={value} className="segmented-option">
                <input
                  type="radio"
                  name="recommendation"
                  value={value}
                  disabled={locked}
                  checked={recommendation === value}
                  onChange={() => setRecommendation(value)}
                />
                <span>{t(`recRecommendation.${value}` as Parameters<typeof t>[0])}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <TextArea
          label={t("recScoreNote")}
          disabled={locked}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          error={fieldError(save.error, "note")}
        />
        {others.length > 0 ? (
          <div>
            <h3>{t("recScorecards")}</h3>
            {locked ? null : <p className="muted">{t("recOthersHidden")}</p>}
            <ScorecardList interview={{ ...interview, scorecards: others }} />
          </div>
        ) : null}
        <div className="dialog-actions">
          <Button onClick={onClose}>{t("close")}</Button>
          {locked ? null : (
            <>
              <Button type="submit" value="draft" busy={save.isPending}>
                {t("recSaveDraft")}
              </Button>
              <Button kind="primary" type="submit" value="submit" busy={save.isPending}>
                {t("recSubmitScorecard")}
              </Button>
            </>
          )}
        </div>
      </form>
    </Modal>
  );
}

export function MyInterviews() {
  const on = useRecruitOn("interviews");
  const [open, setOpen] = useState<Interview | null>(null);
  const list = useQuery({
    enabled: on,
    queryKey: ["recruitment", "my-interviews"],
    queryFn: () => rapi<Interview[]>("recruitment/interviews/mine"),
  });
  if (!on) return <NotFound />;
  return (
    <Page title={t("recMyInterviewsTitle")} description={t("recMyInterviewsDescription")}>
      <SectionCard flush>
        {list.isLoading ? (
          <Loading />
        ) : list.error ? (
          <ErrorBanner error={list.error} />
        ) : list.data && list.data.length === 0 ? (
          <EmptyState icon={ClipboardCheck} title={t("recNoMyInterviews")} />
        ) : (
          <TableWrap label={t("recMyInterviewsTitle")}>
            <table className="table">
              <thead>
                <tr>
                  <th>{t("recCandidateName")}</th>
                  <th>{t("recPositionTitle")}</th>
                  <th>{t("recWhen")}</th>
                  <th>{t("recPlace")}</th>
                  <th>{t("recScorecard")}</th>
                </tr>
              </thead>
              <tbody>
                {list.data?.map((row) => {
                  const mine = row.scorecards.find((card) => card.mine);
                  return (
                    <tr key={row.id}>
                      <td>
                        <Link to={`/recruitment/candidates/${row.candidate.id}`}>
                          {row.candidate.name}
                        </Link>
                      </td>
                      <td>{row.opening.title}</td>
                      <td>{formatDateTime(row.scheduled_at)}</td>
                      <td>{row.place}</td>
                      <td>
                        <Button
                          aria-label={`${t("recFillScorecard")}: ${row.candidate.name}`}
                          onClick={() => setOpen(row)}
                        >
                          {mine?.submitted_at ? t("recSubmitted") : t("recFillScorecard")}
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableWrap>
        )}
      </SectionCard>
      {open ? <ScorecardDialog interview={open} onClose={() => setOpen(null)} /> : null}
    </Page>
  );
}

// --- settings ------------------------------------------------------------------------------------

function TemplateEditors({ settings }: { settings: RecruitSettings }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [stages, setStages] = useState(settings.stages.map((s) => ({ ...s })));
  const [criteria, setCriteria] = useState([...settings.criteria]);
  const save = useMutation({
    mutationFn: (body: Partial<RecruitSettings>) =>
      rapi<RecruitSettings>("recruitment/settings", "PUT", body),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["recruitment", "settings"] });
      toast(t("recSaved"));
    },
  });
  const swap = (index: number, other: number) =>
    setStages((old) => {
      const copy = [...old];
      const a = copy[index];
      const b = copy[other];
      if (!a || !b) return old;
      copy[index] = b;
      copy[other] = a;
      return copy;
    });
  return (
    <>
      <SectionCard title={t("recStagesTitle")} description={t("recStagesHint")}>
        <ErrorBanner error={save.error} />
        <ul className="plain-list">
          {stages.map((stage, index) => (
            <li key={`${stage.kind}-${index}`} className="row-edit">
              <TextField
                label={t("recStageName")}
                value={stage.name}
                onChange={(e) =>
                  setStages((old) =>
                    old.map((s, i) => (i === index ? { ...s, name: e.target.value } : s)),
                  )
                }
              />
              <IconButton
                icon={ArrowUp}
                label={t("recMoveUp", { name: stage.name })}
                onClick={() => swap(index, index - 1)}
                disabled={index === 0}
              />
              <IconButton
                icon={ArrowDown}
                label={t("recMoveDown", { name: stage.name })}
                onClick={() => swap(index, index + 1)}
                disabled={index === stages.length - 1}
              />
              {["applied", "hired", "rejected"].includes(stage.kind) ? null : (
                <IconButton
                  icon={Trash2}
                  label={t("recRemoveStage", { name: stage.name })}
                  onClick={() => setStages((old) => old.filter((_, i) => i !== index))}
                />
              )}
            </li>
          ))}
        </ul>
        <div className="button-row">
          <Button
            icon={Plus}
            onClick={() => setStages((old) => [...old, { name: "", kind: "other" }])}
          >
            {t("recAddStage")}
          </Button>
          <Button kind="primary" busy={save.isPending} onClick={() => save.mutate({ stages })}>
            {t("save")}
          </Button>
        </div>
      </SectionCard>
      <SectionCard title={t("recCriteriaTitle")} description={t("recCriteriaHint")}>
        <ul className="plain-list">
          {criteria.map((criterion, index) => (
            <li key={index} className="row-edit">
              <TextField
                label={t("recCriterion")}
                value={criterion}
                onChange={(e) =>
                  setCriteria((old) => old.map((c, i) => (i === index ? e.target.value : c)))
                }
              />
              <IconButton
                icon={Trash2}
                label={t("recRemoveCriterion", { name: criterion })}
                onClick={() => setCriteria((old) => old.filter((_, i) => i !== index))}
              />
            </li>
          ))}
        </ul>
        <div className="button-row">
          <Button icon={Plus} onClick={() => setCriteria((old) => [...old, ""])}>
            {t("recAddCriterion")}
          </Button>
          <Button
            kind="primary"
            busy={save.isPending}
            onClick={() => save.mutate({ criteria: criteria.map((c) => c.trim()) })}
          >
            {t("save")}
          </Button>
        </div>
      </SectionCard>
    </>
  );
}

export function RecruitmentSettings() {
  const on = useRecruitOn("openings");
  const toast = useToast();
  const queryClient = useQueryClient();
  const found = useQuery({
    enabled: on,
    queryKey: ["recruitment", "settings"],
    queryFn: () => rapi<RecruitSettings>("recruitment/settings"),
  });
  const [months, setMonths] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (value: number) =>
      rapi<RecruitSettings>("recruitment/settings", "PUT", { retention_months: value }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["recruitment", "settings"] });
      setMonths(null);
      toast(t("recSaved"));
    },
  });
  if (!on) return <NotFound />;
  if (found.isLoading) return <Loading />;
  if (found.error instanceof ApiError && found.error.status === 403) return <NotFound />;
  const settings = found.data;
  if (!settings) return <ErrorBanner error={found.error} />;
  const shown = months ?? String(settings.retention_months);
  return (
    <Page title={t("recSettingsTitle")} description={t("recSettingsDescription")}>
      <SectionCard title={t("recRetention")}>
        <form
          className="form-grid"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate(Number(shown || "0"));
          }}
        >
          <ErrorBanner error={save.error} />
          <TextField
            label={t("recRetention")}
            type="number"
            min={1}
            max={120}
            step={1}
            value={shown}
            hint={t("recRetentionHint")}
            onChange={(e) => setMonths(e.target.value)}
            error={fieldError(save.error, "retention_months")}
          />
          <p className="muted">{t("recRemovedTotal", { count: settings.removed_total })}</p>
          <div className="button-row">
            <Button kind="primary" type="submit" busy={save.isPending}>
              {t("save")}
            </Button>
          </div>
        </form>
      </SectionCard>
      <TemplateEditors
        key={JSON.stringify([settings.stages, settings.criteria])}
        settings={settings}
      />
    </Page>
  );
}
