/** Pieces shared by the Attendance screens: day status, month calendar, day details, corrections. */
import {
  attendanceCorrectionsCreate,
  attendanceMyExplanationsCreate,
  attendanceMyCorrectionsCreate,
  attendanceMyCorrectionsCancel,
  attendanceCorrectionsCancel,
} from "@orgflow/api-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router";

import { call } from "../api";
import {
  CLASS_PROBLEMS,
  STATUS_ORDER,
  addDays,
  classLabel,
  clockTime,
  correctionStatusLabel,
  dayTitle,
  explanationStatusLabel,
  kindLabel,
  outcomeCellLabel,
  outcomeLabel,
  minutesText,
  monthTitle,
  shiftHours,
  shiftMonth,
  sourceLabel,
  statusLabel,
  statusTone,
  zonedDate,
  type AttCorrection,
  type AttDay,
  type AttRecord,
  type AttSummary,
} from "../attendanceData";
import { t } from "../strings";
import { StatTile } from "./charts";
import { type StoredFile } from "../hrData";
import { FileChooser } from "./DynamicField";
import { ConfirmDialog, Modal } from "./Dialog";
import { TextArea } from "./LeaveBits";
import { useToast } from "./Toast";
import { Button, Checkbox, Chip, ErrorBanner, StatusPill, TextField, fieldError } from "./ui";
import { FormProblem, useFormGuard } from "./formFocus";

// --- status ---------------------------------------------------------------------------------------

const PILL: Record<string, "success" | "warning" | "danger" | "neutral"> = {
  present: "success",
  late: "warning",
  incomplete: "warning",
  absent: "danger",
  leave: "neutral",
  off: "neutral",
  none: "neutral",
};

/** The status of a day as a pill: the word is always shown, the colour only helps. */
export function DayStatus({ status }: { status: string | null | undefined }) {
  return (
    <StatusPill tone={PILL[statusTone(status)] ?? "neutral"}>{statusLabel(status)}</StatusPill>
  );
}

const CORRECTION_PILL: Record<string, "success" | "warning" | "danger" | "neutral"> = {
  pending: "warning",
  approved: "success",
  rejected: "danger",
  cancelled: "neutral",
};

export function CorrectionStatus({ status }: { status: string }) {
  return (
    <StatusPill tone={CORRECTION_PILL[status] ?? "neutral"}>
      {correctionStatusLabel(status)}
    </StatusPill>
  );
}

// --- legend and summary ---------------------------------------------------------------------------

export function Legend() {
  return (
    <ul className="att-legend" aria-label={t("attLegend")}>
      {STATUS_ORDER.map((status) => (
        <li key={status}>
          <span className={`att-swatch att-tone-${statusTone(status)}`} aria-hidden="true" />
          {statusLabel(status)}
        </li>
      ))}
    </ul>
  );
}

export function SummaryStats({ summary }: { summary: AttSummary }) {
  return (
    <div className="stat-row" role="group" aria-label={t("attSummary")}>
      <StatTile label={t("attDaysPresent")} value={summary.days_present} />
      <StatTile label={t("attDaysLate")} value={summary.days_late} />
      <StatTile label={t("attDaysAbsent")} value={summary.days_absent} />
      <StatTile label={t("attDaysOnLeave")} value={summary.days_on_leave} />
    </div>
  );
}

// --- month calendar -------------------------------------------------------------------------------

function weekdayIndex(date: string): number {
  const [y = 1970, m = 1, d = 1] = date.split("-").map(Number);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7; // Monday first
}

function daysInMonth(key: string): number {
  const [y = 1970, m = 1] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

const WEEKDAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function MonthSwitch({
  month,
  onChange,
  currentMonth,
}: {
  month: string;
  onChange: (key: string) => void;
  currentMonth?: string;
}) {
  return (
    <div className="year-switch" role="group" aria-label={t("attMonth")}>
      <Button
        icon={ChevronLeft}
        aria-label={t("previousMonth")}
        onClick={() => onChange(shiftMonth(month, -1))}
      />
      <span className="year-value att-month-value">{monthTitle(month)}</span>
      <Button
        icon={ChevronRight}
        aria-label={t("nextMonth")}
        disabled={currentMonth ? month >= currentMonth : false}
        onClick={() => onChange(shiftMonth(month, 1))}
      />
    </div>
  );
}

function cellLabel(date: string, day: AttDay | undefined, zone: string): string {
  if (!day) return dayTitle(date);
  const bits = [dayTitle(date), statusLabel(day.status)];
  const outcome = outcomeCellLabel(day);
  if (outcome) bits.push(outcome);
  if (day.check_in_at) bits.push(`${t("attInLabel")} ${clockTime(day.check_in_at, zone)}`);
  if (day.check_out_at) bits.push(`${t("attOutLabel")} ${clockTime(day.check_out_at, zone)}`);
  return bits.join(", ");
}

/** Monday-first month grid. Each day with data is a button that selects it. */
export function AttendanceCalendar({
  month,
  days,
  selected,
  onSelect,
  zone,
  today,
}: {
  month: string;
  days: AttDay[];
  selected: string | null;
  onSelect: (date: string) => void;
  zone: string;
  today: string;
}) {
  const byDate = new Map(days.map((d) => [d.date, d]));
  const total = daysInMonth(month);
  const lead = weekdayIndex(`${month}-01`);
  const weeks = Math.ceil((lead + total) / 7);
  const title = monthTitle(month);
  return (
    <div
      className="table-wrap att-calendar-wrap"
      role="region"
      aria-label={t("attCalendarFor", { month: title })}
    >
      <table className="att-calendar">
        <caption className="sr-only">{t("attCalendarFor", { month: title })}</caption>
        <thead>
          <tr>
            {WEEKDAY_NAMES.map((name) => (
              <th key={name} scope="col">
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: weeks }, (_, week) => (
            <tr key={week}>
              {Array.from({ length: 7 }, (_, column) => {
                const number = week * 7 + column - lead + 1;
                if (number < 1 || number > total) return <td key={column} className="att-empty" />;
                const date = `${month}-${String(number).padStart(2, "0")}`;
                const day = byDate.get(date);
                const tone = statusTone(day?.status);
                const classes = [
                  "att-day",
                  `att-tone-${day ? tone : "none"}`,
                  date === today ? "att-is-today" : "",
                  selected === date ? "att-selected" : "",
                  day?.incomplete ? "att-dashed" : "",
                ]
                  .filter(Boolean)
                  .join(" ");
                const inner = (
                  <>
                    <span className="att-num">{number}</span>
                    {day ? <span className="att-state">{statusLabel(day.status)}</span> : null}
                    {day && outcomeCellLabel(day) ? (
                      <span className="att-outcome">{outcomeCellLabel(day)}</span>
                    ) : null}
                    {day?.check_in_at ? (
                      <span className="att-times">
                        {clockTime(day.check_in_at, zone)}
                        {day.check_out_at ? `–${clockTime(day.check_out_at, zone)}` : ""}
                      </span>
                    ) : null}
                  </>
                );
                return (
                  <td key={column}>
                    {day ? (
                      <button
                        type="button"
                        className={classes}
                        aria-pressed={selected === date}
                        aria-label={cellLabel(date, day, zone)}
                        onClick={() => onSelect(date)}
                      >
                        {inner}
                      </button>
                    ) : (
                      <div className={classes}>{inner}</div>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// --- day details ----------------------------------------------------------------------------------

function recordFlags(record: AttRecord): string[] {
  return [
    record.superseded ? t("attSuperseded") : null,
    record.late ? t("attLate") : null,
    record.early_leave ? t("attLeftEarly") : null,
    record.outside_geofence ? t("attOutsideArea") : null,
    record.offline || record.stale ? t("attOffline") : null,
    record.auto_closed ? t("attAutoClosed") : null,
  ].filter((x): x is string => Boolean(x));
}

export function RecordList({ records, zone }: { records: AttRecord[]; zone: string }) {
  if (records.length === 0) return <p className="muted">{t("attNoRecords")}</p>;
  return (
    <ul className="att-records" aria-label={t("attRecords")}>
      {records.map((record) => {
        const flags = recordFlags(record);
        return (
          <li key={record.id} className={record.superseded ? "att-superseded" : undefined}>
            <span className="att-record-times">
              <strong>{clockTime(record.check_in_at, zone)}</strong>
              <span aria-hidden="true"> → </span>
              <span className="sr-only"> {t("attOutLabel")} </span>
              <strong>
                {record.check_out_at
                  ? clockTime(record.check_out_at, zone)
                  : record.auto_closed
                    ? t("attNoCheckOut")
                    : t("attStillIn")}
              </strong>
            </span>
            <span className="muted">{sourceLabel(record.source)}</span>
            {flags.map((flag) => (
              <Chip key={flag} tone="warning">
                {flag}
              </Chip>
            ))}
            {record.note ? <span className="att-record-note">{record.note}</span> : null}
          </li>
        );
      })}
    </ul>
  );
}

const OUTCOME_PILL: Record<string, "success" | "warning" | "danger" | "neutral"> = {
  normal: "success",
  late: "warning",
  pending: "warning",
  half_day: "danger",
  absent: "danger",
};

/** What the rules made of a day: the arrival and departure, what it means for pay and the
 * explanations (with a button to send one while there is time). */
export function DayRules({ day, onExplain }: { day: AttDay; onExplain?: (kind: string) => void }) {
  if (!CLASS_PROBLEMS.includes(day.classification)) return null;
  const tone = OUTCOME_PILL[day.outcome] ?? "neutral";
  return (
    <div className="att-rules" data-testid="att-rules">
      <div className="chip-row">
        <Chip tone="warning">{classLabel(day.classification)}</Chip>
        {day.outcome ? <StatusPill tone={tone}>{outcomeLabel(day.outcome)}</StatusPill> : null}
      </div>
      {day.late_minutes > 0 && ["late", "very_late", "both"].includes(day.classification) ? (
        <p className="muted">{t("attLateBy", { minutes: day.late_minutes })}</p>
      ) : null}
      {day.early_minutes > 0 && ["early_leave", "both"].includes(day.classification) ? (
        <p className="muted">{t("attEarlyBy", { minutes: day.early_minutes })}</p>
      ) : null}
      {day.explanations.length > 0 ? (
        <ul className="att-explanation-list">
          {day.explanations.map((e) => (
            <li key={e.id}>
              {t("attExplanationLine", {
                kind: kindLabel(e.kind),
                status: explanationStatusLabel(e.status),
              })}
              {e.status === "rejected" && e.note ? (
                <span className="muted"> “{e.note}”</span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {day.needs_explanation.length > 0 && day.explain_by ? (
        <p className="muted">{t("attExplainBy", { date: dayTitle(day.explain_by) })}</p>
      ) : null}
      {onExplain
        ? day.needs_explanation.map((kind) => (
            <div key={kind} className="section-actions">
              <Button onClick={() => onExplain(kind)}>
                {t("attExplainKind", { kind: kindLabel(kind) })}
              </Button>
            </div>
          ))
        : null}
    </div>
  );
}

export function ExplainDialog({
  date,
  kind,
  deadline,
  onClose,
}: {
  date: string;
  kind: string;
  deadline: string | null;
  onClose: () => void;
}) {
  const formGuard = useFormGuard();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");
  const [file, setFile] = useState<StoredFile | null>(null);
  const send = useMutation({
    mutationFn: () =>
      call(
        attendanceMyExplanationsCreate({
          body: {
            work_date: date,
            kind,
            reason: reason.trim(),
            ...(file ? { attachment_file_id: file.id } : {}),
          },
        }),
      ),
    onSuccess: () => {
      toast(t("attExplainSent"));
      invalidateAttendance(queryClient);
      onClose();
    },
  });
  return (
    <Modal
      open
      title={t("attExplainTitle", { kind: kindLabel(kind), date: dayTitle(date) })}
      onClose={onClose}
    >
      <form
        noValidate
        className="form-stack"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          if (!formGuard.check([[!!reason.trim(), t("needReason")]])) return;
          send.mutate();
        }}
      >
        <p className="dialog-text">{t("attExplainHint")}</p>
        {deadline ? (
          <p className="muted">{t("attExplainBy", { date: dayTitle(deadline) })}</p>
        ) : null}
        <ErrorBanner error={send.error} />
        <TextArea
          label={t("attExplainReason")}
          value={reason}
          maxLength={500}
          onChange={(event) => setReason(event.target.value)}
          error={fieldError(send.error, "reason")}
        />
        <FileChooser
          label={t("attExplainFile")}
          purpose="attendance.explanation_attachment"
          value={file}
          onChange={setFile}
          error={fieldError(send.error, "attachment_file_id")}
        />
        <div className="dialog-actions">
          <Button onClick={onClose}>{t("cancel")}</Button>
          <FormProblem problem={formGuard.problem} />
          <Button kind="primary" type="submit" busy={send.isPending}>
            {t("attExplainSend")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function DayDetail({
  day,
  date,
  zone,
  children,
  onExplain,
}: {
  day: AttDay | undefined;
  date: string;
  zone: string;
  children?: ReactNode;
  onExplain?: (kind: string) => void;
}) {
  return (
    <div className="att-detail" aria-live="polite">
      <div className="att-detail-head">
        <h3 className="att-detail-title">{dayTitle(date, true)}</h3>
        <DayStatus status={day?.status} />
      </div>
      {day ? (
        <>
          <div className="chip-row">
            {day.late ? <Chip tone="warning">{t("attLate")}</Chip> : null}
            {day.early_leave ? <Chip tone="warning">{t("attLeftEarly")}</Chip> : null}
            {day.adjusted ? <Chip tone="primary">{t("attAdjusted")}</Chip> : null}
            {day.flagged ? <Chip tone="warning">{t("attFlagged")}</Chip> : null}
            {day.off_day_work ? <Chip>{t("attOffDayWork")}</Chip> : null}
            {day.worked_minutes > 0 ? (
              <Chip>{t("attWorked", { time: minutesText(day.worked_minutes) })}</Chip>
            ) : null}
            {day.shift ? (
              <Chip>
                {t("attShiftLine", {
                  name: day.shift.name,
                  start: day.shift.start_time,
                  end: day.shift.end_time,
                })}
              </Chip>
            ) : null}
          </div>
          <DayRules day={day} onExplain={onExplain} />
          <RecordList records={day.records} zone={zone} />
        </>
      ) : (
        <p className="muted">{t("attNoRecords")}</p>
      )}
      {children}
    </div>
  );
}

export function ShiftNote({ day }: { day: AttDay | null | undefined }) {
  if (!day?.shift) return <p className="muted">{t("attNoShift")}</p>;
  return (
    <p className="muted">
      {t("attShiftLine", {
        name: day.shift.name,
        start: day.shift.start_time,
        end: day.shift.end_time,
      })}
      {day.shift.crosses_midnight ? ` (${shiftHours(day.shift)})` : ""}
    </p>
  );
}

// --- corrections ----------------------------------------------------------------------------------

export function invalidateAttendance(queryClient: ReturnType<typeof useQueryClient>): void {
  void queryClient.invalidateQueries({ queryKey: ["attendance"] });
  void queryClient.invalidateQueries({ queryKey: ["approvals"] });
}

/** Asks for a correction of a whole day. The times have no offset: the server reads them in the
 * organization time zone, which is also the zone the page shows. */
export function CorrectionDialog({
  open,
  onClose,
  zone,
  today,
  employee,
  day,
}: {
  open: boolean;
  onClose: () => void;
  zone: string;
  today: string;
  /** Set when a manager asks on behalf of somebody. */
  employee?: { id: string; full_name: string };
  /** The day being corrected, when one is selected. */
  day?: AttDay | null;
}) {
  const formGuard = useFormGuard();
  const toast = useToast();
  const queryClient = useQueryClient();
  const first = day?.records.find((r) => !r.superseded) ?? day?.records[0];
  const [form, setForm] = useState({
    date: day?.date ?? today,
    checkIn: first ? clockTime(first.check_in_at, zone) : "",
    checkOut: first?.check_out_at ? clockTime(first.check_out_at, zone) : "",
    nextDay: Boolean(
      first?.check_out_at && zonedDate(first.check_out_at, zone) > (day?.date ?? ""),
    ),
    reason: "",
  });
  const send = useMutation({
    mutationFn: () => {
      const body = {
        work_date: form.date,
        check_in_at: `${form.date}T${form.checkIn}:00`,
        check_out_at: `${form.nextDay ? addDays(form.date, 1) : form.date}T${form.checkOut}:00`,
        reason: form.reason.trim(),
      };
      return employee
        ? call(attendanceCorrectionsCreate({ body: { ...body, employee_id: employee.id } }))
        : call(attendanceMyCorrectionsCreate({ body }));
    },
    onSuccess: () => {
      toast(t("attCorrectionSent"));
      invalidateAttendance(queryClient);
      onClose();
    },
  });
  const complete = Boolean(form.date && form.checkIn && form.checkOut && form.reason.trim());
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((current) => ({ ...current, [key]: value }));
  return (
    <Modal
      open={open}
      title={
        employee
          ? t("attRequestCorrectionFor", { name: employee.full_name })
          : t("attRequestCorrection")
      }
      onClose={onClose}
    >
      {open ? (
        <form
          noValidate
          className="form-stack"
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            if (!formGuard.check([[complete, t("needCorrectionFields")]])) return;
            send.mutate();
          }}
        >
          <p className="dialog-text">
            {employee ? t("attOnBehalfRequestHint") : t("attCorrectionHint")}
          </p>
          <ErrorBanner error={send.error} />
          <TextField
            label={t("attCorrectionDay")}
            type="date"
            value={form.date}
            max={today}
            min={addDays(today, -60)}
            onChange={(event) => set("date", event.target.value)}
            error={fieldError(send.error, "work_date")}
          />
          <div className="form-grid">
            <TextField
              label={t("attCorrectionIn")}
              type="time"
              value={form.checkIn}
              onChange={(event) => set("checkIn", event.target.value)}
              error={fieldError(send.error, "check_in_at")}
            />
            <TextField
              label={t("attCorrectionOut")}
              type="time"
              value={form.checkOut}
              onChange={(event) => set("checkOut", event.target.value)}
              error={fieldError(send.error, "check_out_at")}
            />
          </div>
          <Checkbox
            label={t("attNextDay")}
            checked={form.nextDay}
            onChange={(event) => set("nextDay", event.target.checked)}
          />
          <TextArea
            label={t("attReasonLabel")}
            hint={t("attReasonHint")}
            value={form.reason}
            maxLength={500}
            onChange={(event) => set("reason", event.target.value)}
            error={fieldError(send.error, "reason")}
          />
          <div className="dialog-actions">
            <Button onClick={onClose}>{t("cancel")}</Button>
            <FormProblem problem={formGuard.problem} />
            <Button kind="primary" type="submit" busy={send.isPending}>
              {t("attSendRequest")}
            </Button>
          </div>
        </form>
      ) : null}
    </Modal>
  );
}

export function WithdrawDialog({
  correction,
  asManager,
  onClose,
}: {
  correction: AttCorrection | null;
  asManager: boolean;
  onClose: () => void;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const withdraw = useMutation({
    mutationFn: (id: string) =>
      asManager
        ? call(attendanceCorrectionsCancel({ path: { correction_id: id } }))
        : call(attendanceMyCorrectionsCancel({ path: { correction_id: id } })),
    onSuccess: () => {
      toast(t("attCorrectionWithdrawn"));
      invalidateAttendance(queryClient);
      onClose();
    },
  });
  return (
    <ConfirmDialog
      open={correction !== null}
      title={t("attWithdrawTitle")}
      body={t("attWithdrawBody")}
      confirmLabel={t("attWithdraw")}
      busy={withdraw.isPending}
      error={<ErrorBanner error={withdraw.error} />}
      onCancel={onClose}
      onConfirm={() => correction && withdraw.mutate(correction.id)}
    />
  );
}

/** One correction request as a list row. */
export function CorrectionRow({
  correction,
  zone,
  showEmployee = false,
  onWithdraw,
}: {
  correction: AttCorrection;
  zone: string;
  showEmployee?: boolean;
  onWithdraw?: (correction: AttCorrection) => void;
}) {
  return (
    <li className="att-correction">
      <div className="att-correction-main">
        <Link to={`/attendance/corrections/${correction.id}`} className="att-correction-link">
          {showEmployee ? `${correction.employee.full_name}, ` : ""}
          {dayTitle(correction.work_date)}
        </Link>
        <span className="muted">
          {clockTime(correction.check_in_at, zone)} → {clockTime(correction.check_out_at, zone)}
        </span>
        <CorrectionStatus status={correction.status} />
      </div>
      <p className="att-correction-reason">{correction.reason}</p>
      {correction.can_cancel && onWithdraw ? (
        <Button onClick={() => onWithdraw(correction)}>{t("attWithdraw")}</Button>
      ) : null}
    </li>
  );
}
