import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { UserPlus, Users, X } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useParams } from "react-router";

import { useDepartments } from "../data";
import { ConfirmDialog, Modal } from "../components/Dialog";
import { EmployeePicker, type PersonRef } from "../components/EmployeePicker";
import { FileChooser } from "../components/DynamicField";
import { FormProblem, useFormGuard } from "../components/formFocus";
import { TextArea } from "../components/LeaveBits";
import { useToast } from "../components/Toast";
import {
  CertBadge,
  EnrolmentBadge,
  ListCard,
  RequestDialog,
  SessionBadge,
  whereText,
} from "../components/TrainingBits";
import {
  Button,
  ButtonLink,
  DetailList,
  ErrorBanner,
  FilterSelect,
  IconButton,
  Loading,
  Notice,
  Page,
  SectionCard,
  SelectField,
  Segmented,
  TableWrap,
  TextField,
  fieldError,
} from "../components/ui";
import { formatDateTime } from "../format";
import { can } from "../permissions";
import { useQueryPage, useQueryState } from "../queryState";
import { useSession } from "../session";
import { t, type MessageKey } from "../strings";
import {
  CATALOGUE_MANAGE,
  ENROL,
  attendanceLabel,
  hoursText,
  outcomeLabel,
  queryString,
  rapi,
  seatsText,
  useTrainOn,
  type EnrolResult,
  type Enrolment,
  type Page as PageOf,
  type Session,
} from "../trainingData";
import { NotFound } from "./Status";

const sessionKey = (id: string | undefined) => ["training", "session", id] as const;

// --- enrol people or a department ----------------------------------------------------------------

function EnrolDialog({ session, onClose }: { session: Session; onClose: () => void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const guard = useFormGuard();
  const departments = useDepartments();
  const [mode, setMode] = useState<"people" | "department">("people");
  const [people, setPeople] = useState<PersonRef[]>([]);
  const [department, setDepartment] = useState("");
  const [result, setResult] = useState<EnrolResult | null>(null);
  const enrol = useMutation({
    mutationFn: () =>
      rapi<EnrolResult>(
        `training/sessions/${session.id}/enrolments`,
        "POST",
        mode === "people"
          ? { employee_ids: people.map((p) => p.id) }
          : { department_id: department },
      ),
    onSuccess: async (done) => {
      await queryClient.invalidateQueries({ queryKey: ["training"] });
      setResult(done);
      toast(
        t("trnEnrolDone", {
          enrolled: done.enrolled.length,
          waitlisted: done.waitlisted.length,
          skipped: done.skipped.length,
        }),
      );
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const ready = mode === "people" ? people.length > 0 : department !== "";
    if (guard.check([[ready, t("trnEnrolNeed")]])) enrol.mutate();
  };
  const reasons = new Map<string, number>();
  for (const skipped of result?.skipped ?? [])
    reasons.set(skipped.reason, (reasons.get(skipped.reason) ?? 0) + 1);
  return (
    <Modal open title={t("trnEnrolTitle")} onClose={onClose}>
      <form onSubmit={submit} noValidate className="form-stack">
        <ErrorBanner error={enrol.error} />
        <FormProblem problem={guard.problem} />
        {session.full ? <Notice>{t("trnFullEnrolNote")}</Notice> : null}
        <Segmented
          label={t("trnEnrolMode")}
          name="trn-enrol-mode"
          value={mode}
          options={[
            { value: "people", label: t("trnEnrolPeople") },
            { value: "department", label: t("trnEnrolDepartment") },
          ]}
          onChange={(value) => setMode(value === "department" ? "department" : "people")}
        />
        {mode === "people" ? (
          <>
            <EmployeePicker
              label={t("trnEnrolAdd")}
              value={null}
              onChange={(person) => {
                if (person && !people.some((p) => p.id === person.id))
                  setPeople((rows) => [...rows, person]);
              }}
            />
            {people.length > 0 ? (
              <ul className="plain-list" aria-label={t("trnEnrolPeople")}>
                {people.map((p) => (
                  <li key={p.id} className="row-edit">
                    <span>{p.full_name}</span>
                    <IconButton
                      icon={X}
                      label={t("trnEnrolRemove", { name: p.full_name })}
                      onClick={() => setPeople((rows) => rows.filter((r) => r.id !== p.id))}
                    />
                  </li>
                ))}
              </ul>
            ) : null}
          </>
        ) : (
          <SelectField
            label={t("department")}
            value={department}
            onChange={(event) => setDepartment(event.target.value)}
            options={[
              { value: "", label: "—" },
              ...(departments.data ?? []).map((d) => ({ value: d.id, label: d.name })),
            ]}
            error={fieldError(enrol.error, "department_id")}
          />
        )}
        {result && reasons.size > 0 ? (
          <Notice>
            {t("trnSkipped")}:{" "}
            {[...reasons.entries()]
              .map(
                ([reason, count]) =>
                  `${
                    ["ALREADY_ENROLLED", "NOT_FOUND", "OWN_ENROLMENT", "OUT_OF_REACH"].includes(
                      reason,
                    )
                      ? t(`trnSkip.${reason}` as MessageKey)
                      : reason
                  } (${count})`,
              )
              .join(", ")}
          </Notice>
        ) : null}
        <div className="dialog-actions">
          <Button onClick={onClose}>{result ? t("close") : t("cancel")}</Button>
          <Button kind="primary" type="submit" busy={enrol.isPending}>
            {t("trnEnrol")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

// --- attendance and completion -------------------------------------------------------------------

function RecordDialog({ row, onClose }: { row: Enrolment; onClose: () => void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const guard = useFormGuard();
  const certificatesOn = useTrainOn("certificates");
  const [attendance, setAttendance] = useState(row.attendance);
  const [outcome, setOutcome] = useState(row.outcome);
  const [score, setScore] = useState(row.score === null ? "" : String(row.score));
  const [feedback, setFeedback] = useState(row.feedback);
  const [file, setFile] = useState<{ id: string; name: string; size: number } | null>(null);
  const save = useMutation({
    mutationFn: async () => {
      if (attendance && attendance !== row.attendance) {
        await rapi(`training/enrolments/${row.id}/attendance`, "PUT", { attendance });
      }
      let done: Enrolment | null = null;
      if (outcome) {
        done = await rapi<Enrolment>(`training/enrolments/${row.id}/completion`, "PUT", {
          outcome,
          ...(score.trim() === "" ? {} : { score: score.trim() }),
          feedback: feedback.trim(),
        });
      }
      const certificate = done?.certificate ?? row.certificate;
      if (file && outcome === "completed" && certificate) {
        await rapi(`training/certificates/${certificate.id}/file`, "POST", { file_id: file.id });
      }
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["training"] });
      toast(t("trnRecorded"));
      onClose();
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const n = Number(score);
    const ok = guard.check([
      [attendance !== "" || outcome === "", t("trnNeedPresent")],
      [outcome === "" || attendance === "present", t("trnOutcomeNeedsPresent")],
      [score.trim() === "" || (!Number.isNaN(n) && n >= 0 && n <= 100), t("trnNeedScore")],
    ]);
    if (ok) save.mutate();
  };
  const name = row.employee?.name ?? "";
  return (
    <Modal open title={t("trnRecordTitle", { name })} onClose={onClose}>
      <form onSubmit={submit} noValidate className="form-stack">
        <ErrorBanner error={save.error} />
        <FormProblem problem={guard.problem} />
        <SelectField
          label={t("trnAttendanceField")}
          value={attendance}
          onChange={(event) => setAttendance(event.target.value)}
          options={[
            { value: "", label: attendanceLabel("") },
            ...["present", "absent", "excused"].map((v) => ({
              value: v,
              label: attendanceLabel(v),
            })),
          ]}
          error={fieldError(save.error, "attendance")}
        />
        <SelectField
          label={t("trnOutcomeField")}
          value={outcome}
          onChange={(event) => setOutcome(event.target.value)}
          options={[
            { value: "", label: t("trnOutcomeNone") },
            { value: "completed", label: outcomeLabel("completed") },
            { value: "not_completed", label: outcomeLabel("not_completed") },
          ]}
          error={fieldError(save.error, "outcome")}
        />
        {outcome ? (
          <>
            <TextField
              label={t("trnScoreField")}
              type="number"
              min={0}
              max={100}
              value={score}
              onChange={(event) => setScore(event.target.value)}
              error={fieldError(save.error, "score")}
            />
            <TextArea
              label={t("trnFeedbackField")}
              maxLength={1000}
              value={feedback}
              onChange={(event) => setFeedback(event.target.value)}
              error={fieldError(save.error, "feedback")}
            />
          </>
        ) : null}
        {certificatesOn && outcome === "completed" ? (
          <FileChooser
            label={t("trnCertFileField")}
            hint={t("trnCertFileHint")}
            purpose="training.certificate"
            value={file}
            onChange={setFile}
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

// --- the roster ----------------------------------------------------------------------------------

function Roster({ session }: { session: Session }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [page, setPage] = useQueryPage();
  const [status, setStatus] = useQueryState("roster", "");
  const [recording, setRecording] = useState<Enrolment | null>(null);
  const [removing, setRemoving] = useState<Enrolment | null>(null);
  const started = new Date(session.starts_at) <= new Date();
  const list = useQuery({
    queryKey: ["training", "roster", session.id, { page, status }],
    queryFn: () =>
      rapi<PageOf<Enrolment>>(
        `training/sessions/${session.id}/enrolments${queryString({ page, status })}`,
      ),
  });
  const remove = useMutation({
    mutationFn: (row: Enrolment) => rapi(`training/enrolments/${row.id}/cancel`, "POST"),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["training"] });
      setRemoving(null);
      toast(t("trnPlaceCancelled"));
    },
  });
  return (
    <>
      <p className="muted">
        {t("trnRosterCount", { enrolled: session.enrolled_count, waiting: session.waitlist_count })}
        {" · "}
        {t("trnRosterPrivacy")}
      </p>
      <FilterSelect
        label={t("trnRosterFilter")}
        value={status}
        onChange={(event) => {
          setStatus(event.target.value);
          setPage(1);
        }}
        options={[
          { value: "", label: t("trnRosterActive") },
          { value: "enrolled", label: t("trnStatus.enrolled") },
          { value: "waitlisted", label: t("trnWaitlist") },
          { value: "cancelled", label: t("trnStatus.cancelled") },
        ]}
      />
      <ListCard
        title={t("trnRoster")}
        list={list}
        empty={t("trnRosterNone")}
        icon={Users}
        page={page}
        onPage={setPage}
        render={(rows) => (
          <TableWrap label={t("trnRoster")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">{t("trnPerson")}</th>
                  <th scope="col">{t("status")}</th>
                  <th scope="col">{t("trnAttendanceCol")}</th>
                  <th scope="col">{t("trnOutcomeCol")}</th>
                  <th scope="col">{t("trnCertificate")}</th>
                  <th scope="col">{t("actions")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>
                      {row.employee?.name ?? "—"}
                      {row.employee?.department ? (
                        <div className="muted">{row.employee.department}</div>
                      ) : null}
                    </td>
                    <td>
                      <EnrolmentBadge row={row} />
                    </td>
                    <td>{attendanceLabel(row.attendance)}</td>
                    <td>
                      {outcomeLabel(row.outcome)}
                      {row.outcome && row.score !== null ? (
                        <div className="muted">{t("trnScoreValue", { score: row.score })}</div>
                      ) : null}
                    </td>
                    <td>{row.certificate ? <CertBadge cert={row.certificate} /> : "—"}</td>
                    <td className="cell-actions">
                      {row.status === "enrolled" && started && session.status !== "cancelled" ? (
                        <Button onClick={() => setRecording(row)}>
                          {t("trnRecord")}
                          <span className="sr-only"> {row.employee?.name}</span>
                        </Button>
                      ) : null}
                      {row.status !== "cancelled" && session.status === "scheduled" ? (
                        <Button
                          kind="ghost"
                          onClick={() => {
                            remove.reset();
                            setRemoving(row);
                          }}
                        >
                          {t("trnCancelPlace")}
                          <span className="sr-only"> {row.employee?.name}</span>
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      />
      {recording ? <RecordDialog row={recording} onClose={() => setRecording(null)} /> : null}
      <ConfirmDialog
        open={removing !== null}
        title={t("trnCancelPlaceTitle", { name: removing?.employee?.name ?? "" })}
        body={t("trnCancelPlaceBody")}
        confirmLabel={t("trnCancelPlace")}
        danger
        busy={remove.isPending}
        error={<ErrorBanner error={remove.error} />}
        onConfirm={() => removing && remove.mutate(removing)}
        onCancel={() => setRemoving(null)}
      />
    </>
  );
}

// --- cancel and complete the session -------------------------------------------------------------

function CancelSessionDialog({ session, onClose }: { session: Session; onClose: () => void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");
  const cancel = useMutation({
    mutationFn: () =>
      rapi(`training/sessions/${session.id}/cancel`, "POST", { reason: reason.trim() }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["training"] });
      toast(t("trnSessionCancelled"));
      onClose();
    },
  });
  return (
    <Modal open title={t("trnCancelSessionTitle")} onClose={onClose}>
      <form
        noValidate
        className="form-stack"
        onSubmit={(event) => {
          event.preventDefault();
          cancel.mutate();
        }}
      >
        <p className="dialog-text">{t("trnCancelSessionBody")}</p>
        <ErrorBanner error={cancel.error} />
        <TextArea
          label={t("trnCancelReason")}
          maxLength={300}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
        <div className="dialog-actions">
          <Button onClick={onClose}>{t("cancel")}</Button>
          <Button kind="danger" type="submit" busy={cancel.isPending}>
            {t("trnCancelSession")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

// --- the page ------------------------------------------------------------------------------------

type Action = "enrol" | "cancel" | "complete" | "request" | "leave" | null;

export function SessionPage() {
  const on = useTrainOn();
  const requestsOn = useTrainOn("requests");
  const { me } = useSession();
  const { id } = useParams();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [action, setAction] = useState<Action>(null);
  const manage = can(me, CATALOGUE_MANAGE);
  const enrolRight = can(me, ENROL);
  const session = useQuery({
    enabled: on && Boolean(id),
    queryKey: sessionKey(id),
    queryFn: () => rapi<Session>(`training/sessions/${id}`),
  });
  const done = async () => {
    await queryClient.invalidateQueries({ queryKey: ["training"] });
    setAction(null);
  };
  const complete = useMutation({
    mutationFn: () => rapi(`training/sessions/${id}/complete`, "POST"),
    onSuccess: async () => {
      await done();
      toast(t("trnSessionCompleted"));
    },
  });
  const leave = useMutation({
    mutationFn: (enrolmentId: string) => rapi(`training/enrolments/${enrolmentId}/cancel`, "POST"),
    onSuccess: async () => {
      await done();
      toast(t("trnEnrolmentCancelled"));
    },
  });
  if (!on) return <NotFound />;
  if (session.isLoading) return <Loading />;
  const data = session.data;
  if (!data) return <NotFound />;
  const started = new Date(data.starts_at) <= new Date();
  const scheduled = data.status === "scheduled";
  const mine = data.my_enrolment;
  const hr = manage || enrolRight;
  const mayAsk = requestsOn && data.can_request && Boolean(me?.employee);
  return (
    <Page
      title={t("trnSessionTitle", { course: data.course.title })}
      description={t("trnSessionDescription")}
      back={
        hr
          ? { to: `/training/courses/${data.course.id}`, label: t("trnCourseDetail") }
          : { to: "/training", label: t("trnNavMine") }
      }
      actions={
        <>
          {manage && scheduled ? (
            <ButtonLink to={`/training/sessions/${data.id}/edit`}>{t("edit")}</ButtonLink>
          ) : null}
          {manage && scheduled && started ? (
            <Button onClick={() => setAction("complete")}>{t("trnCompleteSession")}</Button>
          ) : null}
          {manage && scheduled ? (
            <Button kind="danger" onClick={() => setAction("cancel")}>
              {t("trnCancelSession")}
            </Button>
          ) : null}
          {enrolRight && scheduled && !started ? (
            <Button kind="primary" icon={UserPlus} onClick={() => setAction("enrol")}>
              {t("trnEnrol")}
            </Button>
          ) : null}
          {mayAsk ? (
            <Button kind="primary" onClick={() => setAction("request")}>
              {t("trnRequestThis")}
            </Button>
          ) : null}
          {mine && scheduled && !started ? (
            <Button onClick={() => setAction("leave")}>{t("trnCancelEnrolment")}</Button>
          ) : null}
        </>
      }
    >
      <ErrorBanner error={complete.error} />
      {scheduled && started && hr ? <Notice>{t("trnStartedNote")}</Notice> : null}
      {data.full && scheduled && mayAsk ? <Notice>{t("trnFullNote")}</Notice> : null}
      <SectionCard title={t("trnSessionDetail")}>
        <DetailList
          rows={[
            { label: t("status"), value: <SessionBadge status={data.status} /> },
            ...(mine
              ? [
                  {
                    label: t("trnMyPlace"),
                    value: mine.status === "waitlisted" ? t("trnYouAreWaiting") : t("trnYouAreIn"),
                  },
                ]
              : []),
            { label: t("trnStarts"), value: formatDateTime(data.starts_at) },
            { label: t("trnEnds"), value: formatDateTime(data.ends_at) },
            {
              label: t("trnWhere"),
              value: whereText(data.venue, data.course.delivery_mode === "online"),
            },
            ...(data.link
              ? [
                  {
                    label: t("trnMeetingLink"),
                    value: (
                      <a href={data.link} target="_blank" rel="noreferrer noopener">
                        {data.link}
                      </a>
                    ),
                  },
                ]
              : []),
            { label: t("trnTrainer"), value: data.trainer_name || "—" },
            { label: t("trnHours"), value: hoursText(data.hours) },
            { label: t("trnCapacity"), value: seatsText(data) },
            ...(data.waitlist_count > 0
              ? [
                  {
                    label: t("trnWaitlist"),
                    value: t("trnWaitingCount", { count: data.waitlist_count }),
                  },
                ]
              : []),
            ...(data.enrol_deadline
              ? [{ label: t("trnDeadline"), value: formatDateTime(data.enrol_deadline) }]
              : []),
            ...(data.status_note ? [{ label: t("trnStatusNote"), value: data.status_note }] : []),
          ]}
        />
      </SectionCard>
      {enrolRight ? <Roster session={data} /> : null}
      {action === "enrol" ? <EnrolDialog session={data} onClose={() => setAction(null)} /> : null}
      {action === "cancel" ? (
        <CancelSessionDialog session={data} onClose={() => setAction(null)} />
      ) : null}
      {action === "request" ? (
        <RequestDialog course={data.course} sessionId={data.id} onClose={() => setAction(null)} />
      ) : null}
      <ConfirmDialog
        open={action === "complete"}
        title={t("trnCompleteTitle")}
        body={t("trnCompleteBody")}
        confirmLabel={t("trnCompleteSession")}
        busy={complete.isPending}
        onConfirm={() => complete.mutate()}
        onCancel={() => setAction(null)}
      />
      <ConfirmDialog
        open={action === "leave"}
        title={t("trnCancelEnrolmentTitle")}
        body={t(mine?.status === "waitlisted" ? "trnCancelWaitBody" : "trnCancelEnrolmentBody", {
          course: data.course.title,
        })}
        confirmLabel={t("trnCancelEnrolment")}
        danger
        busy={leave.isPending}
        error={<ErrorBanner error={leave.error} />}
        onConfirm={() => mine && leave.mutate(mine.id)}
        onCancel={() => setAction(null)}
      />
    </Page>
  );
}
