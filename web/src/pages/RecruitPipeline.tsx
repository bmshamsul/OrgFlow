import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRightLeft, UserPlus } from "lucide-react";
import { useState, type DragEvent, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";

import { ApiError } from "../api";
import { Avatar } from "../components/Avatar";
import { Modal } from "../components/Dialog";
import { TextArea } from "../components/LeaveBits";
import { Menu, MenuItem } from "../components/Menu";
import { useToast } from "../components/Toast";
import {
  Button,
  Checkbox,
  ErrorBanner,
  Loading,
  SearchField,
  SelectField,
  Switch,
  TextField,
  fieldError,
} from "../components/ui";
import { formatDate } from "../format";
import { queryString, rapi, uploadCv, type Candidate, type Opening } from "../recruitData";
import { t } from "../strings";

function RejectDialog({
  candidate,
  stageId,
  onClose,
  onDone,
}: {
  candidate: Candidate;
  stageId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState("");
  const [withdrew, setWithdrew] = useState(false);
  const [missing, setMissing] = useState("");
  const reject = useMutation({
    mutationFn: () =>
      rapi(`recruitment/candidates/${candidate.id}/move`, "POST", {
        stage_id: stageId,
        reason,
        withdrawn: withdrew,
      }),
    onSuccess: onDone,
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!reason.trim()) return setMissing(t("needReason"));
    setMissing("");
    reject.mutate();
  };
  return (
    <Modal open title={t("recRejectTitle", { name: candidate.name })} onClose={onClose}>
      <form onSubmit={submit} noValidate className="form-grid">
        <ErrorBanner error={reject.error} />
        <TextArea
          label={t("recRejectReason")}
          required
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          error={missing || fieldError(reject.error, "reason")}
        />
        <Checkbox
          label={t("recWithdrew")}
          checked={withdrew}
          onChange={(e) => setWithdrew(e.target.checked)}
        />
        <div className="dialog-actions">
          <Button onClick={onClose}>{t("cancel")}</Button>
          <Button kind="danger" type="submit" busy={reject.isPending}>
            {t("recReject")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function AddCandidateDialog({ openingId, onClose }: { openingId: string; onClose: () => void }) {
  const navigate = useNavigate();
  const [draft, setDraft] = useState({ name: "", email: "", phone: "", source: "other" });
  const [cv, setCv] = useState<File | null>(null);
  const [missing, setMissing] = useState<Record<string, string>>({});
  const make = useMutation({
    mutationFn: async () => {
      const fileId = cv ? await uploadCv(cv) : undefined;
      return rapi<Candidate>(`recruitment/openings/${openingId}/candidates`, "POST", {
        ...draft,
        cv_file_id: fileId,
      });
    },
    onSuccess: (made) => navigate(`/recruitment/candidates/${made.id}`),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const problems: Record<string, string> = {};
    if (!draft.name.trim()) problems.name = t("needName");
    if (!draft.email.includes("@")) problems.email = t("careersNeedEmail");
    setMissing(problems);
    if (Object.keys(problems).length === 0) make.mutate();
  };
  return (
    <Modal open title={t("recAddCandidate")} onClose={onClose}>
      <form onSubmit={submit} noValidate className="form-grid">
        <ErrorBanner error={make.error} />
        <TextField
          label={t("recCandidateName")}
          required
          autoFocus
          value={draft.name}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          error={missing.name ?? fieldError(make.error, "name")}
        />
        <TextField
          label={t("recEmail")}
          type="email"
          required
          value={draft.email}
          onChange={(e) => setDraft({ ...draft, email: e.target.value })}
          error={missing.email ?? fieldError(make.error, "email")}
        />
        <TextField
          label={t("recPhone")}
          type="tel"
          value={draft.phone}
          onChange={(e) => setDraft({ ...draft, phone: e.target.value })}
          error={fieldError(make.error, "phone")}
        />
        <SelectField
          label={t("recSource")}
          value={draft.source}
          onChange={(e) => setDraft({ ...draft, source: e.target.value })}
          options={["referral", "other"].map((value) => ({
            value,
            label: t(`recSource.${value}` as Parameters<typeof t>[0]),
          }))}
        />
        <div className="field">
          <label htmlFor="rec-new-cv">{t("recCv")}</label>
          <input
            id="rec-new-cv"
            type="file"
            accept=".pdf,.docx,application/pdf"
            onChange={(e) => setCv(e.target.files?.[0] ?? null)}
          />
        </div>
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

/** The candidates of one opening as columns by stage: drag a card or use its "Move to" menu. */
export function Pipeline({ opening }: { opening: Opening }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const [rejected, setRejected] = useState(false);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<{ candidate: Candidate; stageId: string } | null>(
    null,
  );
  const [adding, setAdding] = useState(false);
  const list = useQuery({
    queryKey: ["recruitment", "opening-candidates", opening.id, { q, rejected }],
    queryFn: () =>
      rapi<Candidate[]>(
        `recruitment/openings/${opening.id}/candidates${queryString({ q, include_closed: rejected })}`,
      ),
  });
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["recruitment", "opening-candidates"] }),
      queryClient.invalidateQueries({ queryKey: ["recruitment", "opening", opening.id] }),
    ]);
  const move = useMutation({
    mutationFn: ({ id, stageId }: { id: string; stageId: string }) =>
      rapi(`recruitment/candidates/${id}/move`, "POST", { stage_id: stageId }),
    onSuccess: refresh,
  });
  const request = (candidate: Candidate, stageId: string) => {
    const target = opening.stages.find((s) => s.id === stageId);
    if (!target || target.id === candidate.stage.id) return;
    if (target.kind === "hired") return navigate(`/recruitment/candidates/${candidate.id}`);
    if (target.kind === "rejected") return setRejecting({ candidate, stageId });
    move.mutate(
      { id: candidate.id, stageId },
      { onSuccess: () => toast(t("recMoved", { stage: target.name })) },
    );
  };
  const stages = opening.stages.filter((s) => rejected || s.kind !== "rejected");
  const onDrop = (event: DragEvent, stageId: string) => {
    event.preventDefault();
    const id = event.dataTransfer.getData("text/plain") || dragging;
    setDragging(null);
    setOver(null);
    const found = list.data?.find((c) => c.id === id);
    if (found) request(found, stageId);
  };
  return (
    <div className="tboard-wrap">
      <div className="toolbar">
        <SearchField
          label={t("recSearchCandidates")}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <Switch
          label={t("recShowRejected")}
          checked={rejected}
          onChange={(e) => setRejected(e.target.checked)}
        />
        <Button icon={UserPlus} onClick={() => setAdding(true)}>
          {t("recAddCandidate")}
        </Button>
      </div>
      <ErrorBanner error={move.error instanceof ApiError ? move.error : list.error} />
      {list.isLoading ? (
        <Loading />
      ) : (
        <div className="tboard" role="group" aria-label={t("recBoard")}>
          {stages.map((stage) => {
            const cards = (list.data ?? []).filter((c) => c.stage.id === stage.id);
            return (
              <section
                key={stage.id}
                className={`tboard-column is-current${over === stage.id ? " is-over" : ""}`}
                aria-labelledby={`rec-h-${stage.id}`}
                data-stage={stage.name}
                onDragOver={(event) => {
                  if (!dragging) return;
                  event.preventDefault();
                  setOver(stage.id);
                }}
                onDragLeave={() => setOver((now) => (now === stage.id ? null : now))}
                onDrop={(event) => onDrop(event, stage.id)}
              >
                <h3 id={`rec-h-${stage.id}`} className="tboard-heading">
                  {stage.name} <span className="tboard-count">{cards.length}</span>
                </h3>
                <ul className="tboard-cards">
                  {cards.map((card) => (
                    <li
                      key={card.id}
                      className="tboard-card"
                      draggable
                      onDragStart={(event) => {
                        event.dataTransfer.setData("text/plain", card.id);
                        event.dataTransfer.effectAllowed = "move";
                        setDragging(card.id);
                      }}
                      onDragEnd={() => {
                        setDragging(null);
                        setOver(null);
                      }}
                    >
                      <div className="tboard-card-head">
                        <Link to={`/recruitment/candidates/${card.id}`} className="task-title">
                          {card.name}
                        </Link>
                        <Menu
                          label={t("recMoveCandidate", { name: card.name })}
                          trigger={<ArrowRightLeft size={16} aria-hidden="true" />}
                          header={<span className="muted">{t("recMoveTo")}</span>}
                        >
                          {opening.stages
                            .filter((s) => s.id !== card.stage.id)
                            .map((s) => (
                              <MenuItem key={s.id} onSelect={() => request(card, s.id)}>
                                {s.name}
                              </MenuItem>
                            ))}
                        </Menu>
                      </div>
                      <div className="tboard-card-meta">
                        <span className="muted">
                          {t(`recSource.${card.source || "other"}` as Parameters<typeof t>[0])}
                        </span>
                        <span className="muted">{formatDate(card.created_at)}</span>
                      </div>
                      <div className="tboard-card-person">
                        <Avatar name={card.name} seed={card.id} size={24} />
                        <span>{card.email}</span>
                      </div>
                    </li>
                  ))}
                  {cards.length === 0 ? (
                    <li className="tboard-empty">{t("recBoardEmpty")}</li>
                  ) : null}
                </ul>
              </section>
            );
          })}
        </div>
      )}
      {rejecting ? (
        <RejectDialog
          candidate={rejecting.candidate}
          stageId={rejecting.stageId}
          onClose={() => setRejecting(null)}
          onDone={() => {
            setRejecting(null);
            void refresh();
          }}
        />
      ) : null}
      {adding ? (
        <AddCandidateDialog openingId={opening.id} onClose={() => setAdding(false)} />
      ) : null}
    </div>
  );
}

export { RejectDialog };
