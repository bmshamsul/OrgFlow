import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import type { LucideIcon } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router";

import { formatDate, formatDateTime } from "../format";
import {
  certStatusLabel,
  certificateNote,
  enrolmentStatusLabel,
  enrolmentTone,
  hoursText,
  rapi,
  seatsText,
  sessionStatusLabel,
  sessionTone,
  type CertSummary,
  type Enrolment,
  type Page as PageOf,
  type Session,
  type TrainingRequest,
} from "../trainingData";
import { t } from "../strings";
import { Modal } from "./Dialog";
import { FormProblem, useFormGuard } from "./formFocus";
import { TextArea } from "./LeaveBits";
import { useToast } from "./Toast";
import {
  Button,
  EmptyState,
  ErrorBanner,
  Loading,
  Notice,
  Pager,
  SectionCard,
  SelectField,
  StatusPill,
  TableWrap,
  fieldError,
} from "./ui";

export const EnrolmentBadge = ({
  row,
}: {
  row: Pick<Enrolment, "status" | "waitlist_position">;
}) => (
  <>
    <StatusPill tone={enrolmentTone(row.status)}>{enrolmentStatusLabel(row.status)}</StatusPill>
    {row.status === "waitlisted" && row.waitlist_position ? (
      <div className="muted">{t("trnWaitPosition", { position: row.waitlist_position })}</div>
    ) : null}
  </>
);

export const SessionBadge = ({ status }: { status: string }) => (
  <StatusPill tone={sessionTone(status)}>{sessionStatusLabel(status)}</StatusPill>
);

/** A certificate's state with the words that say how long it lasts (never colour alone). */
export function CertBadge({ cert }: { cert: CertSummary }) {
  const tone =
    cert.status === "valid"
      ? cert.expiring
        ? "warning"
        : "success"
      : cert.status === "expired"
        ? "danger"
        : "neutral";
  const label =
    cert.status === "valid" && cert.expiring
      ? certificateNote(cert, formatDate)
      : certStatusLabel(cert.status);
  return (
    <>
      <StatusPill tone={tone}>{label}</StatusPill>
      {cert.status === "valid" && !cert.expiring ? (
        <div className="muted">{certificateNote(cert, formatDate)}</div>
      ) : cert.status === "expired" ? (
        <div className="muted">{certificateNote(cert, formatDate)}</div>
      ) : null}
    </>
  );
}

export const whereText = (venue: string, online: boolean) =>
  venue || (online ? t("trnOnline") : "—");

/** Places of one session: how many are left and how many wait. */
export function Seats({ session }: { session: Session }) {
  return (
    <>
      <span>{seatsText(session)}</span>
      {session.waitlist_count > 0 ? (
        <div className="muted">{t("trnWaitingCount", { count: session.waitlist_count })}</div>
      ) : null}
    </>
  );
}

/** Sessions of one or more courses. ``onRequest`` adds the "Request this training" button. */
export function SessionsTable({
  rows,
  label,
  showCourse = false,
  onRequest,
}: {
  rows: Session[];
  label: string;
  showCourse?: boolean;
  onRequest?: (session: Session) => void;
}) {
  return (
    <TableWrap label={label}>
      <table className="data-table">
        <thead>
          <tr>
            {showCourse ? <th scope="col">{t("trnCourse")}</th> : null}
            <th scope="col">{t("trnWhen")}</th>
            <th scope="col">{t("trnWhere")}</th>
            <th scope="col" className="cell-num">
              {t("trnHours")}
            </th>
            <th scope="col">{t("trnCapacity")}</th>
            <th scope="col">{t("status")}</th>
            <th scope="col">{t("actions")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              {showCourse ? <td>{row.course.title}</td> : null}
              <td>{formatDateTime(row.starts_at)}</td>
              <td>{whereText(row.venue, row.course.delivery_mode === "online")}</td>
              <td className="cell-num">{hoursText(row.hours)}</td>
              <td>
                <Seats session={row} />
              </td>
              <td>
                <SessionBadge status={row.status} />
                {row.my_enrolment ? (
                  <div className="muted">
                    {row.my_enrolment.status === "waitlisted"
                      ? t("trnYouAreWaiting")
                      : t("trnYouAreIn")}
                  </div>
                ) : null}
              </td>
              <td className="cell-actions">
                <Link to={`/training/sessions/${row.id}`}>
                  {t("trnOpenSession")}
                  <span className="sr-only">
                    {" "}
                    {row.course.title} {formatDateTime(row.starts_at)}
                  </span>
                </Link>
                {onRequest && row.can_request ? (
                  <Button onClick={() => onRequest(row)}>
                    {t("trnRequestThis")}
                    <span className="sr-only">
                      {" "}
                      {row.course.title} {formatDateTime(row.starts_at)}
                    </span>
                  </Button>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableWrap>
  );
}

/** Ask for a course, optionally for one session, with a reason (the manager decides in Approvals). */
export function RequestDialog({
  course,
  sessionId,
  onClose,
}: {
  course: { id: string; title: string };
  sessionId?: string;
  onClose: () => void;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const guard = useFormGuard();
  const [chosen, setChosen] = useState(sessionId ?? "");
  const [reason, setReason] = useState("");
  const sessions = useQuery({
    queryKey: ["training", "course-sessions", course.id, "open"],
    queryFn: () => rapi<PageOf<Session>>(`training/courses/${course.id}/sessions?page_size=100`),
  });
  const open = (sessions.data?.results ?? []).filter((s) => s.can_request || s.id === sessionId);
  const send = useMutation({
    mutationFn: () =>
      rapi<TrainingRequest>("training/requests", "POST", {
        course_id: course.id,
        ...(chosen ? { session_id: chosen } : {}),
        reason: reason.trim(),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["training"] });
      toast(t("trnRequestSent"));
      onClose();
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (guard.check([[reason.trim() !== "", t("trnRequestNeedReason")]])) send.mutate();
  };
  const picked = open.find((s) => s.id === chosen);
  return (
    <Modal open title={t("trnRequestTitle", { course: course.title })} onClose={onClose}>
      <form onSubmit={submit} noValidate className="form-stack">
        <ErrorBanner error={send.error} />
        <FormProblem problem={guard.problem} />
        <SelectField
          label={t("trnRequestSession")}
          value={chosen}
          onChange={(event) => setChosen(event.target.value)}
          options={[
            { value: "", label: t("trnRequestAnySession") },
            ...open.map((s) => ({
              value: s.id,
              label: `${formatDateTime(s.starts_at)} · ${seatsText(s)}`,
            })),
          ]}
          error={fieldError(send.error, "session_id")}
        />
        {picked?.full ? <Notice>{t("trnFullNote")}</Notice> : null}
        <TextArea
          label={t("trnRequestReason")}
          hint={t("trnRequestReasonHint")}
          required
          maxLength={1000}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          error={fieldError(send.error, "reason")}
        />
        <div className="dialog-actions">
          <Button onClick={onClose}>{t("cancel")}</Button>
          <Button kind="primary" type="submit" busy={send.isPending}>
            {t("trnRequestSend")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** One list in a card: loading, error, empty, the table the caller draws, and the pager. */
export function ListCard<T>({
  list,
  empty,
  icon,
  page,
  onPage,
  render,
  title,
}: {
  title?: string;
  list: UseQueryResult<PageOf<T>>;
  empty: string;
  icon: LucideIcon;
  page: number;
  onPage: (page: number) => void;
  render: (rows: T[]) => ReactNode;
}) {
  return (
    <SectionCard flush title={title}>
      {list.isLoading ? (
        <Loading />
      ) : list.error ? (
        <ErrorBanner error={list.error} />
      ) : list.data && list.data.results.length === 0 ? (
        <EmptyState icon={icon} title={empty} />
      ) : (
        render(list.data?.results ?? [])
      )}
      {list.data ? (
        <Pager page={page} pageSize={list.data.page_size} count={list.data.count} onPage={onPage} />
      ) : null}
    </SectionCard>
  );
}
