import {
  attendanceEmployeeHistory,
  attendanceEmployeeRecordCreate,
  type Employee,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";

import { call } from "../api";
import {
  AttendanceCalendar,
  CorrectionDialog,
  DayDetail,
  Legend,
  MonthSwitch,
  SummaryStats,
  invalidateAttendance,
} from "./AttendanceBits";
import { Modal } from "./Dialog";
import { TextArea } from "./LeaveBits";
import { useToast } from "./Toast";
import { Button, Checkbox, ErrorBanner, SectionCard, TextField, fieldError } from "./ui";
import {
  addDays,
  as,
  monthKey,
  useAttendanceOn,
  useOrgZone,
  zonedDate,
  type AttDay,
  type AttHistory,
} from "../attendanceData";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { FormProblem, useFormGuard } from "./formFocus";

function AddRecordDialog({
  employee,
  day,
  today,
  onClose,
}: {
  employee: Employee;
  day: string;
  today: string;
  onClose: () => void;
}) {
  const formGuard = useFormGuard();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    date: day,
    checkIn: "",
    checkOut: "",
    nextDay: false,
    note: "",
  });
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((current) => ({ ...current, [key]: value }));
  const save = useMutation({
    mutationFn: () =>
      call(
        attendanceEmployeeRecordCreate({
          path: { employee_id: employee.id },
          body: {
            check_in_at: `${form.date}T${form.checkIn}:00`,
            ...(form.checkOut
              ? {
                  check_out_at: `${form.nextDay ? addDays(form.date, 1) : form.date}T${form.checkOut}:00`,
                }
              : {}),
            note: form.note.trim(),
          },
        }),
      ),
    onSuccess: () => {
      toast(t("attRecordSaved"));
      invalidateAttendance(queryClient);
      onClose();
    },
  });
  return (
    <Modal open title={t("attAddRecordFor", { name: employee.full_name })} onClose={onClose}>
      <form
        noValidate
        className="form-stack"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          if (
            !formGuard.check([
              [!!form.date, t("needDate")],
              [!!form.checkIn, t("needCheckIn")],
              [!!form.note.trim(), t("needNote")],
            ])
          )
            return;
          save.mutate();
        }}
      >
        <p className="dialog-text">{t("attAddRecordHint")}</p>
        <ErrorBanner error={save.error} />
        <TextField
          label={t("attDate")}
          type="date"
          value={form.date}
          max={today}
          onChange={(event) => set("date", event.target.value)}
        />
        <div className="form-grid">
          <TextField
            label={t("attCorrectionIn")}
            type="time"
            value={form.checkIn}
            onChange={(event) => set("checkIn", event.target.value)}
            error={fieldError(save.error, "check_in_at")}
          />
          <TextField
            label={t("attCheckOutOptional")}
            type="time"
            value={form.checkOut}
            onChange={(event) => set("checkOut", event.target.value)}
            error={fieldError(save.error, "check_out_at")}
          />
        </div>
        <Checkbox
          label={t("attNextDay")}
          checked={form.nextDay}
          onChange={(event) => set("nextDay", event.target.checked)}
        />
        <TextArea
          label={t("attNote")}
          value={form.note}
          maxLength={500}
          onChange={(event) => set("note", event.target.value)}
          error={fieldError(save.error, "note")}
        />
        <div className="dialog-actions">
          <Button onClick={onClose}>{t("cancel")}</Button>
          <FormProblem problem={formGuard.problem} />
          <Button kind="primary" type="submit" busy={save.isPending}>
            {t("attSave")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** "Attendance" tab of an employee profile: the month, its days and records, and what a manager may do. */
export function AttendanceTab({ employee, active }: { employee: Employee; active: boolean }) {
  const { me } = useSession();
  const zone = useOrgZone();
  const on = useAttendanceOn("checkin");
  const correctionsOn = useAttendanceOn("corrections");
  const today = zonedDate(new Date().toISOString(), zone);
  const [month, setMonth] = useState(monthKey(today));
  const [selected, setSelected] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [correcting, setCorrecting] = useState<{ day: AttDay | null; n: number } | null>(null);
  const history = useQuery({
    enabled: on && active,
    queryKey: ["attendance", "employee-history", employee.id, month],
    queryFn: () =>
      call(
        attendanceEmployeeHistory({ path: { employee_id: employee.id }, query: { month } }),
      ).then((r) => as<AttHistory>(r)),
    retry: false,
  });
  const days = history.data?.days ?? [];
  const chosen = selected ?? (month === monthKey(today) ? today : null);
  const chosenDay = days.find((d) => d.date === chosen);
  const mayManage = can(me, "attendance.record.manage");
  const ownProfile = me?.employee?.id === employee.id;
  return (
    <div className="tab-stack">
      <SectionCard
        title={t("attSummary")}
        actions={
          <MonthSwitch
            month={month}
            currentMonth={monthKey(today)}
            onChange={(key) => {
              setMonth(key);
              setSelected(null);
            }}
          />
        }
      >
        <ErrorBanner error={history.error} />
        {history.data ? <SummaryStats summary={history.data.summary} /> : null}
        <div className="att-calendar-block" aria-busy={history.isPending || undefined}>
          <AttendanceCalendar
            month={month}
            days={days}
            selected={chosen}
            onSelect={setSelected}
            zone={zone}
            today={today}
          />
          <Legend />
        </div>
        {chosen ? (
          <DayDetail day={chosenDay} date={chosen} zone={zone}>
            {mayManage && chosen <= today ? (
              <div className="section-actions att-actions">
                {ownProfile ? null : ( // BR-41, BR-63: your own days change by correction only
                  <Button icon={Plus} onClick={() => setAdding(chosen)}>
                    {t("attAddRecord")}
                  </Button>
                )}
                {correctionsOn ? (
                  <Button
                    icon={CalendarClock}
                    onClick={() => setCorrecting({ day: chosenDay ?? null, n: Date.now() })}
                  >
                    {t("attOnBehalfRequest")}
                  </Button>
                ) : null}
              </div>
            ) : null}
          </DayDetail>
        ) : (
          <p className="muted">{t("attSelectDay")}</p>
        )}
      </SectionCard>
      {adding ? (
        <AddRecordDialog
          employee={employee}
          day={adding}
          today={today}
          onClose={() => setAdding(null)}
        />
      ) : null}
      {correcting ? (
        <CorrectionDialog
          key={correcting.n}
          open
          zone={zone}
          today={today}
          day={correcting.day}
          employee={{ id: employee.id, full_name: employee.full_name }}
          onClose={() => setCorrecting(null)}
        />
      ) : null}
    </div>
  );
}
