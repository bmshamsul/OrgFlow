import {
  approvalsApprove,
  approvalsCancel,
  approvalsComment,
  approvalsGet,
  approvalsHistory,
  approvalsInbox,
  approvalsReject,
  type ApprovalRequestSummary,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  CircleAlert,
  Clock,
  Inbox,
  MessageSquare,
  Send,
  Users,
  XCircle,
} from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";

import { ApiError, call } from "../api";
import { AttachmentList, RequestStatus, TextArea } from "../components/LeaveBits";
import { ConfirmDialog } from "../components/Dialog";
import { Tabs } from "../components/Tabs";
import { useToast } from "../components/Toast";
import {
  Button,
  DetailList,
  EmptyState,
  ErrorBanner,
  FilterSelect,
  Loading,
  Notice,
  Page,
  Pager,
  RelativeTime,
  SectionCard,
  SkeletonRows,
  TableWrap,
  rowOpener,
} from "../components/ui";
import { formatDateTime } from "../format";
import { as, useApprovalsAvailable, type Attachment } from "../leaveData";
import { can } from "../permissions";
import { useSession } from "../session";
import { hasMessage, t, type MessageKey } from "../strings";
import { NotFound } from "./Status";
import { useQueryPage } from "../queryState";

const PAGE_SIZE = 20;

export function subjectLabel(subjectType: string): string {
  const key = `subject.${subjectType}`;
  return hasMessage(key) ? t(key as MessageKey) : subjectType;
}

type Named = { id: string; name: string };

function Requests({
  rows,
  loading,
  showStatus,
  selfId,
}: {
  rows: ApprovalRequestSummary[];
  loading: boolean;
  showStatus: boolean;
  selfId?: string;
}) {
  const navigate = useNavigate();
  return (
    <TableWrap label={t("approvalRequests")}>
      <table className="data-table table-clickable">
        <thead>
          <tr>
            <th scope="col">{t("request")}</th>
            <th scope="col">{t("requestedBy")}</th>
            <th scope="col">{t("submitted")}</th>
            <th scope="col">{showStatus ? t("status") : t("level")}</th>
          </tr>
        </thead>
        <tbody>
          {loading ? <SkeletonRows columns={4} /> : null}
          {rows.map((request) => {
            // The person the request is for (a request made on their behalf still names them).
            const by =
              as<Named | null | undefined>(request.requester) ??
              as<Named | undefined>(request.requested_by);
            return (
              <tr key={request.id} onClick={rowOpener(() => navigate(`/approvals/${request.id}`))}>
                <td>
                  <Link to={`/approvals/${request.id}`} className="strong">
                    {request.title}
                  </Link>
                  {request.summary ? <div className="muted">{request.summary}</div> : null}
                </td>
                <td>{by?.id === selfId ? t("you") : (by?.name ?? "—")}</td>
                <td>
                  <RelativeTime value={request.created_at} />
                </td>
                <td>
                  {showStatus ? (
                    <RequestStatus status={request.status} />
                  ) : (
                    t("levelNumber", { level: request.current_level })
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableWrap>
  );
}

function InboxTab() {
  const [page, setPage] = useQueryPage("inbox.");
  const list = useQuery({
    queryKey: ["approvals", "inbox", page],
    queryFn: () => call(approvalsInbox({ query: { page, page_size: PAGE_SIZE } })),
  });
  const rows = list.data?.results ?? [];
  return (
    <SectionCard flush>
      <ErrorBanner error={list.error} />
      {!list.isPending && rows.length === 0 ? (
        <EmptyState icon={Inbox} title={t("inboxEmpty")} body={t("inboxEmptyBody")} />
      ) : (
        <Requests rows={rows} loading={list.isPending} showStatus={false} />
      )}
      {list.data && list.data.count > PAGE_SIZE ? (
        <Pager page={page} pageSize={PAGE_SIZE} count={list.data.count} onPage={setPage} />
      ) : null}
    </SectionCard>
  );
}

function TeamTab() {
  const [page, setPage] = useState(1);
  const list = useQuery({
    queryKey: ["approvals", "team", page],
    queryFn: () => call(approvalsInbox({ query: { page, page_size: PAGE_SIZE, scope: "team" } })),
  });
  const rows = list.data?.results ?? [];
  return (
    <SectionCard flush>
      <ErrorBanner error={list.error} />
      {!list.isPending && rows.length === 0 ? (
        <EmptyState icon={Users} title={t("teamEmpty")} body={t("teamEmptyBody")} />
      ) : (
        <Requests rows={rows} loading={list.isPending} showStatus />
      )}
      {list.data && list.data.count > PAGE_SIZE ? (
        <Pager page={page} pageSize={PAGE_SIZE} count={list.data.count} onPage={setPage} />
      ) : null}
    </SectionCard>
  );
}

function MyRequestsTab() {
  const { me } = useSession();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("");
  const list = useQuery({
    queryKey: ["approvals", "history", { page, status }],
    queryFn: () =>
      call(
        approvalsHistory({ query: { page, page_size: PAGE_SIZE, status: status || undefined } }),
      ),
  });
  const rows = list.data?.results ?? [];
  return (
    <SectionCard flush>
      <div className="toolbar">
        <FilterSelect
          label={t("filterByStatus")}
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            setPage(1);
          }}
          options={[
            { value: "", label: t("allStatuses") },
            { value: "pending", label: t("status.pending") },
            { value: "approved", label: t("status.approved") },
            { value: "rejected", label: t("status.rejected") },
            { value: "cancelled", label: t("status.cancelled") },
            { value: "blocked", label: t("status.blocked") },
          ]}
        />
      </div>
      <ErrorBanner error={list.error} />
      {!list.isPending && rows.length === 0 ? (
        <EmptyState icon={Send} title={t("noRequests")} body={t("noRequestsBody")} />
      ) : (
        <Requests rows={rows} loading={list.isPending} showStatus selfId={me?.user.id} />
      )}
      {list.data && list.data.count > PAGE_SIZE ? (
        <Pager page={page} pageSize={PAGE_SIZE} count={list.data.count} onPage={setPage} />
      ) : null}
    </SectionCard>
  );
}

export function ApprovalsPage() {
  const available = useApprovalsAvailable();
  const [params, setParams] = useSearchParams();
  if (!available) return <NotFound />;
  const tab = params.get("tab") ?? "inbox";
  return (
    <Page title={t("approvals")} description={t("approvalsDescription")}>
      <Tabs
        label={t("approvalTabs")}
        active={tab}
        onChange={(key) => setParams(key === "inbox" ? {} : { tab: key }, { replace: true })}
        tabs={[
          { key: "inbox", label: t("toDecide"), panel: <InboxTab /> },
          { key: "team", label: t("teamRequests"), panel: <TeamTab /> },
          { key: "requests", label: t("myRequests"), panel: <MyRequestsTab /> },
        ]}
      />
    </Page>
  );
}

// --- one request --------------------------------------------------------------------------------

type Step = {
  level: number;
  approver: Named | null;
  decided_as: "approver" | "superior" | "notice";
  /** The person the level first pointed at, when they had no account and it went up the line. */
  escalated_from: Named | null;
  escalation_reason: string;
  created_at: string;
  decision: string | null;
  /** The level was settled by someone else or the request ended: this step will not be decided. */
  closed: boolean;
  comment: string;
  decided_at: string | null;
};
type Comment = { id: string; author: Named; body: string; created_at: string };
type Level = { order: number; name: string; rule: string };
type Subject = {
  fields?: { key: string; label: string; value: string }[];
  attachments?: Attachment[];
};

type Event = {
  key: string;
  at: string | null;
  tone: "submitted" | "approved" | "rejected" | "waiting" | "skipped" | "ended";
  text: string;
  comment?: string;
};

function escalationKey(
  reason: string,
): "eventEscalated" | "eventEscalatedInactive" | "eventEscalatedDecided" | "eventEscalatedLeave" {
  if (reason === "on_leave") return "eventEscalatedLeave";
  if (reason === "inactive_employee") return "eventEscalatedInactive";
  if (reason === "decided_earlier") return "eventEscalatedDecided";
  return "eventEscalated";
}

function levelName(levels: Level[], order: number): string {
  const level = levels.find((l) => l.order === order);
  return level?.name || t("levelNumber", { level: order });
}

export function ApprovalDetail() {
  const { id = "" } = useParams();
  const { me } = useSession();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [deciding, setDeciding] = useState<"approve" | "reject" | "withdraw" | null>(null);
  const [comment, setComment] = useState("");
  const [missing, setMissing] = useState(false);
  const [note, setNote] = useState("");
  const query = useQuery({
    queryKey: ["approvals", "request", id],
    queryFn: () => call(approvalsGet({ path: { request_id: id } })),
    retry: false,
  });

  const done = (message: string) => {
    setDeciding(null);
    setComment("");
    setMissing(false);
    toast(message);
    void queryClient.invalidateQueries({ queryKey: ["approvals"] });
    void queryClient.invalidateQueries({ queryKey: ["leave"] });
    void queryClient.invalidateQueries({ queryKey: ["attendance"] });
    void queryClient.invalidateQueries({ queryKey: ["notifications"] });
  };
  const decide = useMutation({
    mutationFn: (kind: "approve" | "reject") => {
      const body = { comment: comment.trim(), level: query.data?.current_level };
      return call(
        kind === "approve"
          ? approvalsApprove({ path: { request_id: id }, body })
          : approvalsReject({ path: { request_id: id }, body }),
      );
    },
    onSuccess: (_data, kind) => done(kind === "approve" ? t("approvedToast") : t("rejectedToast")),
    // Someone decided first (409): show where the request stands now.
    // The dialog closes, so nobody approves the next level without seeing it.
    onError: (caught) => {
      setDeciding(null);
      toast(caught instanceof ApiError ? caught.message : t("error.UNKNOWN"), "error");
      void queryClient.invalidateQueries({ queryKey: ["approvals"] });
    },
  });
  const withdraw = useMutation({
    mutationFn: () => call(approvalsCancel({ path: { request_id: id } })),
    onSuccess: () => done(t("withdrawnToast")),
  });
  const addNote = useMutation({
    mutationFn: () => call(approvalsComment({ path: { request_id: id }, body: { body: note } })),
    onSuccess: () => {
      setNote("");
      void queryClient.invalidateQueries({ queryKey: ["approvals", "request", id] });
    },
  });

  if (query.isPending) return <Loading />;
  if (query.error instanceof ApiError && [403, 404].includes(query.error.status))
    return <NotFound />;
  if (!query.data) return <ErrorBanner error={query.error} />;
  const r = query.data;
  const levels = as<Level[]>(r.levels);
  const steps = as<Step[]>(r.steps);
  const comments = as<Comment[]>(r.comments);
  const subject = as<Subject>(r.subject);
  const requester = as<Named>(r.requested_by);
  const open = r.status === "pending" || r.status === "blocked";

  const events: Event[] = [
    {
      key: "submitted",
      at: r.created_at,
      tone: "submitted",
      text: t("eventSubmitted", { name: requester.id === me?.user.id ? t("you") : requester.name }),
    },
  ];
  const person = as<Named | null>(r.requester)?.name ?? "";
  for (const [index, step] of steps.entries()) {
    const name = step.approver?.name ?? "";
    if (step.decided_as === "notice") {
      events.push({
        key: `step-${index}`,
        at: step.decided_at,
        tone: "approved",
        text: t("eventNotice"),
      });
      continue;
    }
    if (step.escalated_from) {
      events.push({
        key: `escalated-${index}`,
        at: step.created_at,
        tone: "submitted",
        text: t(escalationKey(step.escalation_reason), {
          name,
          from: step.escalated_from.name,
          level: levelName(levels, step.level),
        }),
      });
    }
    if (step.decision === "approved" || step.decision === "rejected") {
      const approved = step.decision === "approved";
      const args = { name, person, level: levelName(levels, step.level) };
      events.push({
        key: `step-${index}`,
        at: step.decided_at,
        tone: step.decision,
        text:
          step.decided_as === "superior"
            ? t(approved ? "eventApprovedSuperior" : "eventRejectedSuperior", args)
            : t(approved ? "eventApproved" : "eventRejected", args),
        comment: step.comment,
      });
    } else if (step.decision === "skipped") {
      events.push({
        key: `step-${index}`,
        at: step.decided_at,
        tone: "skipped",
        text: t("eventSkipped", { name }),
      });
    } else if (r.status === "pending" && !step.closed) {
      events.push({
        key: `step-${index}`,
        at: null,
        tone: "waiting",
        text: t("eventWaiting", { name, level: levelName(levels, step.level) }),
      });
    }
  }
  if (r.status === "cancelled")
    events.push({ key: "ended", at: r.decided_at, tone: "ended", text: t("eventWithdrawn") });
  events.sort((a, b) => (a.at ?? "9999").localeCompare(b.at ?? "9999"));

  const isCorrection = r.subject_type === "attendance.correction";
  const field = (key: string) => subject.fields?.find((f) => f.key === key)?.value ?? "";
  // A correction shows what is recorded next to what is asked for; the rest stays in the list.
  const rows = (subject.fields ?? [])
    .filter((f) => !isCorrection || !["recorded", "check_in", "check_out"].includes(f.key))
    .map((f) => ({ label: f.label, value: f.value }));
  const overBudget = (subject.fields ?? []).some((f) => f.key.startsWith("budget_"));
  const current = levels.find((l) => l.order === r.current_level);
  const error = decide.error ?? withdraw.error;
  const asSuperior = r.decide_as === "superior";

  return (
    <Page
      title={r.title}
      description={r.summary || undefined}
      back={{ to: "/approvals", label: t("approvals") }}
      actions={
        <>
          <RequestStatus status={r.status} />
          {r.can_decide ? (
            <>
              <Button
                kind="danger"
                icon={XCircle}
                onClick={() => {
                  decide.reset();
                  setDeciding("reject");
                }}
              >
                {t("reject")}
              </Button>
              <Button
                kind="primary"
                icon={CheckCircle2}
                onClick={() => {
                  decide.reset();
                  setDeciding("approve");
                }}
              >
                {t("approve")}
              </Button>
            </>
          ) : null}
          {r.can_cancel ? (
            <Button
              onClick={() => {
                withdraw.reset();
                setDeciding("withdraw");
              }}
            >
              {t("withdraw")}
            </Button>
          ) : null}
        </>
      }
    >
      {r.status === "blocked" ? (
        <div role="alert" className="banner banner-error">
          <Clock size={18} aria-hidden="true" />
          <span>{r.is_requester ? t("blockedNoticeRequester") : t("blockedNoticeOther")}</span>
        </div>
      ) : null}
      {overBudget ? (
        <div role="status" className="banner banner-warning">
          <CircleAlert size={18} aria-hidden="true" />
          <span>{t("approvalOverBudget")}</span>
        </div>
      ) : null}
      {asSuperior ? <Notice>{t("superiorNotice", { name: person })}</Notice> : null}
      {r.status === "pending" && current && !r.is_notice ? (
        <Notice>
          {t("currentLevel", {
            level: current.name || t("levelNumber", { level: current.order }),
            of: levels.length,
            order: current.order,
          })}
        </Notice>
      ) : null}
      <div className="grid-2">
        <SectionCard title={t("requestDetails")}>
          <DetailList
            rows={[
              { label: t("requestedBy"), value: requester.name },
              { label: t("submitted"), value: formatDateTime(r.created_at) },
              ...rows,
            ]}
          />
          {isCorrection ? (
            <div className="att-compare" role="group" aria-label={t("attApprovalCompare")}>
              <div>
                <h3 className="att-compare-title">{t("attApprovalRecorded")}</h3>
                <p>{field("recorded")}</p>
              </div>
              <div>
                <h3 className="att-compare-title">{t("attRequestedTimes")}</h3>
                <p>
                  <span className="att-compare-label">{t("attCorrectionIn")}</span>{" "}
                  {field("check_in")}
                </p>
                <p>
                  <span className="att-compare-label">{t("attCorrectionOut")}</span>{" "}
                  {field("check_out")}
                </p>
              </div>
            </div>
          ) : null}
          <AttachmentList files={subject.attachments ?? []} />
          {r.subject_type === "finance.expense_claim" &&
          (can(me, "finance.expense.view") || can(me, "finance.expense.create")) ? (
            <p>
              <Link to={`/finance/expenses/${r.subject_id}`}>{t("openExpenseClaim")}</Link>
            </p>
          ) : null}
          {r.subject_type === "finance.advance" &&
          (can(me, "finance.advance.view") || can(me, "finance.advance.create")) ? (
            <p>
              <Link to={`/finance/advances/${r.subject_id}`}>{t("openAdvance")}</Link>
            </p>
          ) : null}
          {r.subject_type === "leave.application" ? (
            <p>
              <Link to={`/leave/applications/${r.subject_id}`}>{t("openLeaveApplication")}</Link>
            </p>
          ) : null}
        </SectionCard>
        <SectionCard title={t("history")}>
          <ol className="timeline" aria-label={t("history")}>
            {events.map((event) => (
              <li key={event.key} className={`timeline-item timeline-${event.tone}`}>
                <span className="timeline-dot" aria-hidden="true" />
                <div>
                  <p className="timeline-text">{event.text}</p>
                  {event.at ? <p className="muted">{formatDateTime(event.at)}</p> : null}
                  {event.comment ? <p className="timeline-comment">“{event.comment}”</p> : null}
                </div>
              </li>
            ))}
          </ol>
        </SectionCard>
      </div>
      <SectionCard title={t("comments")}>
        {comments.length === 0 ? <p className="muted">{t("noComments")}</p> : null}
        <ul className="comment-list">
          {comments.map((c) => (
            <li key={c.id}>
              <p>
                <strong>{c.author.name}</strong>{" "}
                <span className="muted">{formatDateTime(c.created_at)}</span>
              </p>
              <p>{c.body}</p>
            </li>
          ))}
        </ul>
        {open ? (
          <form
            className="comment-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (note.trim()) addNote.mutate();
            }}
          >
            <TextArea
              label={t("addComment")}
              value={note}
              maxLength={2000}
              onChange={(event) => setNote(event.target.value)}
            />
            <ErrorBanner error={addNote.error} />
            <div className="form-actions">
              <Button
                type="submit"
                icon={MessageSquare}
                busy={addNote.isPending}
                disabled={!note.trim()}
              >
                {t("postComment")}
              </Button>
            </div>
          </form>
        ) : null}
      </SectionCard>
      <ConfirmDialog
        open={deciding === "approve" || deciding === "reject"}
        danger={deciding === "reject"}
        title={deciding === "reject" ? t("rejectTitle") : t("approveTitle")}
        body={t(deciding === "reject" ? "rejectBody" : "approveBody", { title: r.title })}
        confirmLabel={deciding === "reject" ? t("reject") : t("approve")}
        busy={decide.isPending}
        error={<ErrorBanner error={error} />}
        onCancel={() => {
          setDeciding(null);
          setMissing(false);
        }}
        onConfirm={() => {
          if (deciding === "reject" && !comment.trim()) {
            setMissing(true);
            return;
          }
          if (deciding === "approve" || deciding === "reject") decide.mutate(deciding);
        }}
      >
        {asSuperior ? (
          <p role="note" className="strong">
            {t("decidingAsSuperior", { name: person })}
          </p>
        ) : null}
        <TextArea
          label={deciding === "reject" ? t("rejectCommentRequired") : t("approveCommentOptional")}
          value={comment}
          maxLength={2000}
          error={missing && deciding === "reject" ? t("commentRequired") : undefined}
          onChange={(event) => {
            setComment(event.target.value);
            setMissing(false);
          }}
        />
      </ConfirmDialog>
      <ConfirmDialog
        open={deciding === "withdraw"}
        danger
        title={t("withdrawTitle")}
        body={t("withdrawBody")}
        confirmLabel={t("withdraw")}
        busy={withdraw.isPending}
        error={<ErrorBanner error={error} />}
        onCancel={() => setDeciding(null)}
        onConfirm={() => withdraw.mutate()}
      />
    </Page>
  );
}
