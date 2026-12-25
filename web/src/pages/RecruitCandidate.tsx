import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarPlus, UserCheck } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useParams } from "react-router";

import { ApiError } from "../api";
import { ConfirmDialog, Modal } from "../components/Dialog";
import { FileItem } from "../components/FileViewer";
import { TextArea } from "../components/LeaveBits";
import { Menu, MenuItem } from "../components/Menu";
import { PrintButton } from "../components/PrintPdf";
import { useToast } from "../components/Toast";
import { BranchSelect } from "../components/OrgChoice";
import {
  Button,
  Checkbox,
  DetailList,
  ErrorBanner,
  Loading,
  Notice,
  Page,
  SectionCard,
  SelectField,
  TextField,
  fieldError,
} from "../components/ui";
import { formatDate, formatDateTime } from "../format";
import { can } from "../permissions";
import {
  MANAGE,
  rapi,
  uploadCv,
  useRecruitOn,
  type Candidate,
  type Interview,
  type Opening,
  type Scorecard,
} from "../recruitData";
import { useSession } from "../session";
import { t } from "../strings";
import { RejectDialog } from "./RecruitPipeline";
import { NotFound } from "./Status";

const keyOf = (id: string) => ["recruitment", "candidate", id];

function ScheduleDialog({ candidate, onClose }: { candidate: Candidate; onClose: () => void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [when, setWhen] = useState("");
  const [minutes, setMinutes] = useState("45");
  const [place, setPlace] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [missing, setMissing] = useState<Record<string, string>>({});
  const people = useQuery({
    queryKey: ["recruitment", "interviewers"],
    queryFn: () => rapi<{ id: string; name: string }[]>("recruitment/interviewers"),
  });
  const make = useMutation({
    mutationFn: () =>
      rapi<Interview>(`recruitment/candidates/${candidate.id}/interviews`, "POST", {
        // The browser's local time with its offset, as the server needs a zone.
        scheduled_at: new Date(when).toISOString(),
        duration_minutes: Number(minutes || "0"),
        place,
        interviewer_ids: picked,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["recruitment"] });
      toast(t("recScheduled"));
      onClose();
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const problems: Record<string, string> = {};
    if (!when) problems.when = t("needDate");
    if (picked.length === 0) problems.people = t("needPeople");
    setMissing(problems);
    if (Object.keys(problems).length === 0) make.mutate();
  };
  return (
    <Modal open title={t("recSchedule")} onClose={onClose}>
      <form onSubmit={submit} noValidate className="form-grid">
        <ErrorBanner error={make.error} />
        <TextField
          label={t("recWhen")}
          type="datetime-local"
          required
          value={when}
          onChange={(e) => setWhen(e.target.value)}
          error={missing.when ?? fieldError(make.error, "scheduled_at")}
        />
        <TextField
          label={t("recDuration")}
          type="number"
          min={10}
          max={480}
          step={1}
          value={minutes}
          onChange={(e) => setMinutes(e.target.value)}
          error={fieldError(make.error, "duration_minutes")}
        />
        <TextField
          label={t("recPlace")}
          value={place}
          onChange={(e) => setPlace(e.target.value)}
          error={fieldError(make.error, "place")}
        />
        <fieldset className="field">
          <legend>{t("recInterviewers")}</legend>
          {people.data?.map((person) => (
            <Checkbox
              key={person.id}
              label={person.name}
              checked={picked.includes(person.id)}
              onChange={(e) =>
                setPicked((old) =>
                  e.target.checked ? [...old, person.id] : old.filter((id) => id !== person.id),
                )
              }
            />
          ))}
          <small className="field-hint">{t("recInterviewersHint")}</small>
          {(missing.people ?? fieldError(make.error, "interviewer_ids")) ? (
            <small className="field-error">
              {missing.people ?? fieldError(make.error, "interviewer_ids")}
            </small>
          ) : null}
        </fieldset>
        <div className="dialog-actions">
          <Button onClick={onClose}>{t("cancel")}</Button>
          <Button kind="primary" type="submit" busy={make.isPending}>
            {t("recSchedule")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function ScorecardList({ interview }: { interview: Interview }) {
  return (
    <ul className="plain-list scorecards">
      {interview.scorecards.map((card: Scorecard) => (
        <li key={card.id}>
          <strong>{card.interviewer.name}</strong>{" "}
          {card.submitted_at ? (
            <span className="muted">
              {t("recSubmitted")} {formatDateTime(card.submitted_at)}
            </span>
          ) : (
            <span className="muted">{t("recPending")}</span>
          )}
          {card.ratings ? (
            <dl className="detail-list">
              {Object.entries(card.ratings).map(([criterion, value]) => (
                <div key={criterion} className="detail-row">
                  <dt>{criterion}</dt>
                  <dd>{value} / 5</dd>
                </div>
              ))}
              {card.recommendation ? (
                <div className="detail-row">
                  <dt>{t("recRecommendation")}</dt>
                  <dd>
                    {t(`recRecommendation.${card.recommendation}` as Parameters<typeof t>[0])}
                  </dd>
                </div>
              ) : null}
              {card.note ? (
                <div className="detail-row">
                  <dt>{t("recScoreNote")}</dt>
                  <dd>{card.note}</dd>
                </div>
              ) : null}
            </dl>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function OfferCard({ candidate }: { candidate: Candidate }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const offer = candidate.offer;
  const [draft, setDraft] = useState({
    salary: offer?.salary ?? "",
    currency: offer?.currency ?? "",
    start_date: offer?.start_date ?? "",
    notes: offer?.notes ?? "",
    status: offer?.status === "accepted" ? "extended" : (offer?.status ?? "draft"),
  });
  const closed = candidate.stage.kind === "hired" || candidate.stage.kind === "rejected";
  const save = useMutation({
    mutationFn: () =>
      rapi(`recruitment/candidates/${candidate.id}/offer`, "PUT", {
        ...draft,
        salary: draft.salary || null,
        start_date: draft.start_date || null,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: keyOf(candidate.id) });
      toast(t("recOfferSaved"));
    },
  });
  return (
    <SectionCard
      title={t("recOffer")}
      actions={
        offer ? (
          <PrintButton
            path={`/api/v1/recruitment/candidates/${candidate.id}/offer/pdf`}
            name="offer-letter.pdf"
          />
        ) : null
      }
    >
      <form
        className="form-grid"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        <ErrorBanner error={save.error} />
        <TextField
          label={t("recOfferSalary")}
          type="number"
          disabled={closed}
          value={draft.salary}
          onChange={(e) => setDraft({ ...draft, salary: e.target.value })}
          error={fieldError(save.error, "salary")}
        />
        <TextField
          label={t("recCurrency")}
          maxLength={3}
          disabled={closed}
          value={draft.currency}
          onChange={(e) => setDraft({ ...draft, currency: e.target.value })}
          error={fieldError(save.error, "currency")}
        />
        <TextField
          label={t("recOfferStart")}
          type="date"
          disabled={closed}
          value={draft.start_date}
          onChange={(e) => setDraft({ ...draft, start_date: e.target.value })}
          error={fieldError(save.error, "start_date")}
        />
        <SelectField
          label={t("recOfferStatus")}
          disabled={closed}
          value={draft.status}
          onChange={(e) => setDraft({ ...draft, status: e.target.value })}
          options={["draft", "extended", "declined"].map((value) => ({
            value,
            label: t(`recOfferStatus.${value}` as Parameters<typeof t>[0]),
          }))}
        />
        <TextArea
          label={t("recOfferNotes")}
          disabled={closed}
          value={draft.notes}
          onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
          error={fieldError(save.error, "notes")}
        />
        {closed ? null : (
          <div className="button-row">
            <Button kind="primary" type="submit" busy={save.isPending}>
              {t("recSaveOffer")}
            </Button>
          </div>
        )}
      </form>
    </SectionCard>
  );
}

function HireDialog({
  candidate,
  opening,
  onClose,
}: {
  candidate: Candidate;
  opening: Opening | undefined;
  onClose: () => void;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [office, setOffice] = useState("");
  const [link, setLink] = useState("");
  const hire = useMutation({
    mutationFn: () =>
      rapi<Candidate>(`recruitment/candidates/${candidate.id}/hire`, "POST", {
        ...(office ? { branch_id: office } : {}),
        ...(link ? { link_employee_id: link } : {}),
      }),
    onSuccess: async (done) => {
      await queryClient.invalidateQueries({ queryKey: ["recruitment"] });
      toast(
        done.employee?.created === false
          ? t("recHireLinked")
          : t("recHired", { name: candidate.name }),
      );
      onClose();
    },
  });
  const existing =
    hire.error instanceof ApiError
      ? hire.error.details.find((d) => d.code === "EMPLOYEE_EXISTS")
      : undefined;
  return (
    <Modal open title={t("recHireTitle", { name: candidate.name })} onClose={onClose}>
      <div className="form-grid">
        <p>{t("recHireHint")}</p>
        <ErrorBanner error={hire.error} />
        {opening && !opening.branch ? (
          <BranchSelect
            label={t("recHireBranch")}
            required
            value={office}
            onChange={setOffice}
            error={fieldError(hire.error, "branch_id")}
          />
        ) : null}
        {existing ? (
          <Notice>
            {t("recLinkInstead")}{" "}
            <Button
              onClick={() => {
                setLink(existing.message);
                setTimeout(() => hire.mutate(), 0);
              }}
            >
              {t("recLinkEmployee")}
            </Button>
          </Notice>
        ) : null}
        <div className="dialog-actions">
          <Button onClick={onClose}>{t("cancel")}</Button>
          <Button
            kind="primary"
            icon={UserCheck}
            busy={hire.isPending}
            onClick={() => hire.mutate()}
          >
            {t("recHire")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export function CandidatePage() {
  const { id = "" } = useParams();
  const on = useRecruitOn("candidates");
  const { me } = useSession();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [scheduling, setScheduling] = useState(false);
  const [hiring, setHiring] = useState(false);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState<string | null>(null);
  const manage = can(me, MANAGE);
  const found = useQuery({
    enabled: on,
    queryKey: keyOf(id),
    queryFn: () => rapi<Candidate>(`recruitment/candidates/${id}`),
  });
  const candidate = found.data;
  const opening = useQuery({
    enabled: Boolean(candidate) && manage,
    queryKey: ["recruitment", "opening", candidate?.opening.id],
    queryFn: () => rapi<Opening>(`recruitment/openings/${candidate?.opening.id}`),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["recruitment"] });
  const move = useMutation({
    mutationFn: (stageId: string) =>
      rapi(`recruitment/candidates/${id}/move`, "POST", { stage_id: stageId }),
    onSuccess: async () => {
      await refresh();
      toast(t("saved"));
    },
  });
  const replaceCv = useMutation({
    mutationFn: async (file: File) => {
      const fileId = await uploadCv(file);
      return rapi(`recruitment/candidates/${id}/cv`, "POST", { file_id: fileId });
    },
    onSuccess: refresh,
  });
  const cancel = useMutation({
    mutationFn: (interviewId: string) => rapi(`recruitment/interviews/${interviewId}`, "DELETE"),
    onSuccess: async () => {
      await refresh();
      toast(t("recInterviewCancelled"));
    },
  });
  if (!on) return <NotFound />;
  if (found.isLoading) return <Loading />;
  if (found.error instanceof ApiError && found.error.status === 404) return <NotFound />;
  if (!candidate) return <ErrorBanner error={found.error} />;
  const full = candidate.level === "manage";
  const closed = candidate.stage.kind === "hired";
  const stages = opening.data?.stages ?? [];
  return (
    <Page
      title={candidate.name || t("recNoCandidates")}
      description={candidate.opening.title}
      back={
        full
          ? {
              to: `/recruitment/openings/${candidate.opening.id}?tab=candidates`,
              label: candidate.opening.title,
            }
          : { to: "/recruitment/interviews", label: t("recMyInterviewsTitle") }
      }
      actions={
        full && !candidate.anonymized && !closed ? (
          <>
            <Menu
              label={t("recMoveTo")}
              triggerClassName="button button-secondary"
              trigger={<span>{candidate.stage.name}</span>}
              caret
              header={<span className="muted">{t("recMoveTo")}</span>}
            >
              {stages
                .filter((s) => s.id !== candidate.stage.id && s.kind !== "hired")
                .map((s) => (
                  <MenuItem
                    key={s.id}
                    onSelect={() =>
                      s.kind === "rejected" ? setRejecting(s.id) : move.mutate(s.id)
                    }
                  >
                    {s.name}
                  </MenuItem>
                ))}
            </Menu>
            {candidate.stage.kind !== "rejected" ? (
              <Button kind="primary" icon={UserCheck} onClick={() => setHiring(true)}>
                {t("recHire")}
              </Button>
            ) : null}
          </>
        ) : null
      }
    >
      <ErrorBanner error={move.error ?? replaceCv.error ?? cancel.error} />
      {candidate.anonymized ? <Notice>{t("recAnonymous")}</Notice> : null}
      <SectionCard title={t("recTabDetails")}>
        <DetailList
          rows={[
            { label: t("recStage"), value: candidate.stage.name },
            ...(full
              ? [
                  { label: t("recEmail"), value: candidate.email },
                  { label: t("recPhone"), value: candidate.phone },
                  {
                    label: t("recSource"),
                    value: t(`recSource.${candidate.source || "other"}` as Parameters<typeof t>[0]),
                  },
                  { label: t("recAppliedOn"), value: formatDate(candidate.created_at) },
                  { label: t("recConsent"), value: formatDate(candidate.consent_at) },
                  { label: t("recRejection"), value: candidate.rejection_reason },
                  {
                    label: t("recEmployee"),
                    value: candidate.employee_id ? (
                      <Link to={`/employees/${candidate.employee_id}`}>{t("recOpenEmployee")}</Link>
                    ) : null,
                  },
                ]
              : []),
            { label: t("recCoverNote"), value: candidate.cover_note },
            {
              label: t("recCv"),
              value: candidate.cv?.length ? (
                <ul className="plain-list">
                  {candidate.cv.map((file) => (
                    <li key={file.id}>
                      <FileItem file={file} />
                    </li>
                  ))}
                </ul>
              ) : (
                t("recNoCv")
              ),
            },
          ]}
        />
        {full && !candidate.anonymized && !closed ? (
          <div className="field">
            <label htmlFor="rec-cv">{t("recAttachCv")}</label>
            <input
              id="rec-cv"
              type="file"
              accept=".pdf,.docx,application/pdf"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) replaceCv.mutate(file);
              }}
            />
          </div>
        ) : null}
      </SectionCard>
      <SectionCard
        title={t("recInterviews")}
        actions={
          full && !candidate.anonymized && candidate.stage.kind !== "rejected" && !closed ? (
            <Button icon={CalendarPlus} onClick={() => setScheduling(true)}>
              {t("recSchedule")}
            </Button>
          ) : null
        }
      >
        {candidate.interviews && candidate.interviews.length > 0 ? (
          candidate.interviews.map((interview) => (
            <div key={interview.id} className="interview">
              <h3>
                {formatDateTime(interview.scheduled_at)}
                {interview.status === "cancelled" ? ` (${interview.status})` : ""}
              </h3>
              <p className="muted">{interview.place}</p>
              <ScorecardList interview={interview} />
              {full && interview.status === "scheduled" ? (
                <Button onClick={() => setConfirmCancel(interview.id)}>
                  {t("recCancelInterview")}
                </Button>
              ) : null}
            </div>
          ))
        ) : (
          <p className="muted">{t("recNoInterviews")}</p>
        )}
      </SectionCard>
      {full && !candidate.anonymized ? (
        <OfferCard key={candidate.offer?.id ?? "new"} candidate={candidate} />
      ) : null}
      {full && candidate.history ? (
        <SectionCard title={t("recHistory")}>
          <ol className="plain-list">
            {candidate.history.map((row, index) => (
              <li key={index}>
                {formatDateTime(row.at)}: {row.from_stage ? `${row.from_stage} → ` : ""}
                {row.to_stage} <span className="muted">({row.by_name})</span>
                {row.note ? <span className="muted"> {row.note}</span> : null}
              </li>
            ))}
          </ol>
        </SectionCard>
      ) : null}
      {scheduling ? (
        <ScheduleDialog candidate={candidate} onClose={() => setScheduling(false)} />
      ) : null}
      {hiring ? (
        <HireDialog candidate={candidate} opening={opening.data} onClose={() => setHiring(false)} />
      ) : null}
      {rejecting ? (
        <RejectDialog
          candidate={candidate}
          stageId={rejecting}
          onClose={() => setRejecting(null)}
          onDone={() => {
            setRejecting(null);
            void refresh();
          }}
        />
      ) : null}
      <ConfirmDialog
        open={confirmCancel !== null}
        title={t("recCancelInterview")}
        confirmLabel={t("recCancelInterview")}
        danger
        onCancel={() => setConfirmCancel(null)}
        onConfirm={() => {
          if (confirmCancel) cancel.mutate(confirmCancel);
          setConfirmCancel(null);
        }}
      />
    </Page>
  );
}
