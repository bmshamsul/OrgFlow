import {
  attendanceCorrectionsGet,
  attendanceMyCheckIn,
  attendanceMyCheckOut,
  attendanceMyCorrectionsGet,
  attendanceMyCorrectionsList,
  attendanceMyHistory,
  attendanceMyToday,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, LogIn, LogOut, Smartphone } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router";

import { ApiError, call } from "../api";
import { readBrowserPosition } from "../geolocation";
import {
  AttendanceCalendar,
  CorrectionDialog,
  CorrectionRow,
  CorrectionStatus,
  DayDetail,
  DayStatus,
  ExplainDialog,
  Legend,
  MonthSwitch,
  RecordList,
  ShiftNote,
  SummaryStats,
  WithdrawDialog,
  invalidateAttendance,
} from "../components/AttendanceBits";
import { useToast } from "../components/Toast";
import {
  Button,
  DetailList,
  EmptyState,
  ErrorBanner,
  Loading,
  Page,
  SectionCard,
} from "../components/ui";
import {
  as,
  clockTime,
  dayTitle,
  minutesText,
  monthKey,
  useAttendanceOn,
  useOrgZone,
  zonedDate,
  type AttCorrection,
  type AttDay,
  type AttHistory,
  type AttToday,
} from "../attendanceData";
import { approvalsAvailable } from "../leaveData";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { NotFound } from "./Status";

function longDate(date: string): string {
  return dayTitle(date, true);
}

/** "09:02", with the day when the moment is not on the work date ("01:10, next day"). */
function momentText(iso: string | null, zone: string, workDate: string): string {
  if (!iso) return "—";
  const time = clockTime(iso, zone);
  return zonedDate(iso, zone) > workDate ? `${time} (${t("attNextDayShort")})` : time;
}

// --- today ----------------------------------------------------------------------------------------

function TodayCard({ today, mayManageSettings }: { today: AttToday; mayManageSettings: boolean }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const zone = today.time_zone || "UTC";
  const open = today.open_record;
  const day = today.day;
  // Whether the last press sent a position (null before any press): a short note when it did not.
  const [shared, setShared] = useState<boolean | null>(null);
  const checkIn = useMutation({
    mutationFn: async () => {
      const position = await readBrowserPosition();
      setShared(position !== null);
      return call(attendanceMyCheckIn({ body: position ?? {} }));
    },
    onSuccess: () => {
      toast(t("attCheckedInToast"));
      invalidateAttendance(queryClient);
    },
  });
  const checkOut = useMutation({
    mutationFn: async () => {
      const position = await readBrowserPosition();
      setShared(position !== null);
      return call(attendanceMyCheckOut({ body: position ?? {} }));
    },
    onSuccess: () => {
      toast(t("attCheckedOutToast"));
      invalidateAttendance(queryClient);
    },
  });
  const done = !open && day?.check_in_at && day.check_out_at;
  return (
    <SectionCard
      title={t("attToday")}
      description={t("attTodayDescription", { date: longDate(today.date), zone })}
    >
      <div className="att-today">
        <div className="att-today-state">
          <p className="att-today-line" aria-live="polite">
            {open
              ? open.work_date === today.date
                ? t("attCheckedInAt", { time: clockTime(open.check_in_at, zone) })
                : t("attCheckedInOn", {
                    date: dayTitle(open.work_date),
                    time: clockTime(open.check_in_at, zone),
                  })
              : done
                ? t("attDoneToday", {
                    in: clockTime(day?.check_in_at, zone),
                    out: clockTime(day?.check_out_at, zone),
                    worked: minutesText(day?.worked_minutes),
                  })
                : t("attNotCheckedIn")}
          </p>
          {day ? <DayStatus status={day.status} /> : null}
          <ShiftNote day={day} />
        </div>
        <div className="att-today-actions">
          {today.can_check_in ? (
            <Button
              kind="primary"
              icon={LogIn}
              busy={checkIn.isPending}
              onClick={() => {
                checkIn.reset();
                checkIn.mutate();
              }}
            >
              {t("attCheckIn")}
            </Button>
          ) : null}
          {today.can_check_out ? (
            <Button
              kind="primary"
              icon={LogOut}
              busy={checkOut.isPending}
              onClick={() => {
                checkOut.reset();
                checkOut.mutate();
              }}
            >
              {t("attCheckOut")}
            </Button>
          ) : null}
        </div>
      </div>
      <ErrorBanner error={checkIn.error ?? checkOut.error} />
      {shared === false && (checkIn.isSuccess || checkOut.isSuccess) ? (
        <p className="att-location-note" role="status">
          {t("attLocationNotShared")}
        </p>
      ) : null}
      {!today.web_checkin_enabled ? (
        <div className="att-phone-note">
          <Smartphone size={18} aria-hidden="true" />
          <p>
            {t("attWebCheckinOff")}
            {mayManageSettings ? (
              <>
                {" "}
                <Link to="/attendance/settings">{t("attSettings")}</Link>.
              </>
            ) : null}
          </p>
        </div>
      ) : null}
    </SectionCard>
  );
}

// --- my attendance --------------------------------------------------------------------------------

export function MyAttendance() {
  const { me } = useSession();
  const zone = useOrgZone();
  const on = useAttendanceOn("checkin") && can(me, "attendance.record.checkin");
  const correctionsOn = useAttendanceOn("corrections") && can(me, "attendance.correction.request");
  const [month, setMonth] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [correcting, setCorrecting] = useState<{ day: AttDay | null; n: number } | null>(null);
  const [withdrawing, setWithdrawing] = useState<AttCorrection | null>(null);
  const [explaining, setExplaining] = useState<{ date: string; kind: string } | null>(null);
  const explainOn = useAttendanceOn("explanations");
  const today = useQuery({
    enabled: on,
    queryKey: ["attendance", "today"],
    queryFn: () => call(attendanceMyToday()).then((r) => as<AttToday>(r)),
    refetchInterval: 60_000,
    refetchOnWindowFocus: "always",
  });
  const todayDate = today.data?.date ?? "";
  const shown = month ?? (todayDate ? monthKey(todayDate) : null);
  const history = useQuery({
    enabled: on && Boolean(shown),
    queryKey: ["attendance", "history", shown],
    queryFn: () =>
      call(attendanceMyHistory({ query: { month: shown ?? undefined } })).then((r) =>
        as<AttHistory>(r),
      ),
  });
  const corrections = useQuery({
    enabled: correctionsOn,
    queryKey: ["attendance", "my-corrections"],
    queryFn: () => call(attendanceMyCorrectionsList({ query: { page_size: 20 } })),
  });
  if (!on) return <NotFound />;

  const days = history.data?.days ?? [];
  const chosen =
    selected ?? (shown && todayDate && shown === monthKey(todayDate) ? todayDate : null);
  const chosenDay = days.find((d) => d.date === chosen);
  const rows = as<AttCorrection[]>(corrections.data?.results ?? []);
  const canCorrect = (date: string) => correctionsOn && date <= todayDate;

  return (
    <Page title={t("attMine")} description={t("attendanceMineDescription")}>
      <ErrorBanner error={today.error} />
      {today.isPending ? (
        <Loading />
      ) : today.data ? (
        <TodayCard today={today.data} mayManageSettings={can(me, "attendance.settings.manage")} />
      ) : null}
      {shown ? (
        <SectionCard
          title={t("attSummary")}
          actions={
            <MonthSwitch
              month={shown}
              onChange={(key) => {
                setMonth(key);
                setSelected(null);
              }}
              currentMonth={todayDate ? monthKey(todayDate) : undefined}
            />
          }
        >
          <ErrorBanner error={history.error} />
          {history.data ? <SummaryStats summary={history.data.summary} /> : null}
          <div className="att-calendar-block" aria-busy={history.isPending || undefined}>
            <AttendanceCalendar
              month={shown}
              days={days}
              selected={chosen}
              onSelect={setSelected}
              zone={zone}
              today={todayDate}
            />
            <Legend />
          </div>
          {chosen ? (
            <DayDetail
              day={chosenDay}
              date={chosen}
              zone={zone}
              onExplain={explainOn ? (kind) => setExplaining({ date: chosen, kind }) : undefined}
            >
              {canCorrect(chosen) ? (
                <div className="section-actions">
                  <Button
                    icon={CalendarClock}
                    onClick={() => setCorrecting({ day: chosenDay ?? null, n: Date.now() })}
                  >
                    {t("attRequestCorrection")}
                  </Button>
                </div>
              ) : null}
            </DayDetail>
          ) : (
            <p className="muted">{t("attSelectDay")}</p>
          )}
        </SectionCard>
      ) : null}
      {correctionsOn ? (
        <SectionCard
          title={t("attCorrections")}
          description={t("attCorrectionsDescription")}
          actions={
            <Button
              icon={CalendarClock}
              onClick={() => setCorrecting({ day: null, n: Date.now() })}
            >
              {t("attRequestCorrection")}
            </Button>
          }
        >
          <ErrorBanner error={corrections.error} />
          {corrections.isPending ? (
            <Loading />
          ) : rows.length === 0 ? (
            <EmptyState
              icon={CalendarClock}
              title={t("attNoCorrections")}
              body={t("attNoCorrectionsBody")}
            />
          ) : (
            <ul className="att-corrections">
              {rows.map((row) => (
                <CorrectionRow
                  key={row.id}
                  correction={row}
                  zone={zone}
                  onWithdraw={setWithdrawing}
                />
              ))}
            </ul>
          )}
        </SectionCard>
      ) : null}
      {correcting ? (
        <CorrectionDialog
          key={correcting.n}
          open
          zone={zone}
          today={todayDate}
          day={correcting.day}
          onClose={() => setCorrecting(null)}
        />
      ) : null}
      <WithdrawDialog
        correction={withdrawing}
        asManager={false}
        onClose={() => setWithdrawing(null)}
      />
      {explaining ? (
        <ExplainDialog
          key={`${explaining.date}-${explaining.kind}`}
          date={explaining.date}
          kind={explaining.kind}
          deadline={days.find((d) => d.date === explaining.date)?.explain_by ?? null}
          onClose={() => setExplaining(null)}
        />
      ) : null}
    </Page>
  );
}

// --- one correction request -----------------------------------------------------------------------

export function CorrectionPage() {
  const { id = "" } = useParams();
  const { me } = useSession();
  const zone = useOrgZone();
  const on = useAttendanceOn("corrections");
  const mayRequest = can(me, "attendance.correction.request");
  const mayView = can(me, "attendance.record.view");
  const mayManage = can(me, "attendance.record.manage");
  const approvals = approvalsAvailable(me);
  const [withdrawing, setWithdrawing] = useState<AttCorrection | null>(null);
  const query = useQuery({
    enabled: on && (mayRequest || mayView),
    queryKey: ["attendance", "correction", id],
    retry: false,
    queryFn: async () => {
      if (mayRequest) {
        try {
          return {
            mine: true,
            data: as<AttCorrection>(
              await call(attendanceMyCorrectionsGet({ path: { correction_id: id } })),
            ),
          };
        } catch (error) {
          if (!(error instanceof ApiError && error.status === 404 && mayView)) throw error;
        }
      }
      return {
        mine: false,
        data: as<AttCorrection>(
          await call(attendanceCorrectionsGet({ path: { correction_id: id } })),
        ),
      };
    },
  });
  if (!on || !(mayRequest || mayView)) return <NotFound />;
  if (query.isPending) return <Loading />;
  if (query.error instanceof ApiError && [403, 404].includes(query.error.status))
    return <NotFound />;
  if (!query.data) return <ErrorBanner error={query.error} />;
  const c = query.data.data;
  return (
    <Page
      title={t("attCorrectionTitle", { date: dayTitle(c.work_date) })}
      back={{
        to: query.data.mine ? "/attendance" : "/attendance/team",
        label: t(query.data.mine ? "attMine" : "attTeam"),
      }}
      actions={
        <>
          <CorrectionStatus status={c.status} />
          {c.can_cancel && (query.data.mine || mayManage) ? (
            <Button onClick={() => setWithdrawing(c)}>{t("attWithdraw")}</Button>
          ) : null}
        </>
      }
    >
      <div className="grid-2">
        <SectionCard title={t("requestDetails")}>
          <DetailList
            rows={[
              { label: t("attRequestedBy"), value: c.employee.full_name },
              { label: t("attCorrectionDay"), value: longDate(c.work_date) },
              { label: t("attCorrectionIn"), value: momentText(c.check_in_at, zone, c.work_date) },
              {
                label: t("attCorrectionOut"),
                value: momentText(c.check_out_at, zone, c.work_date),
              },
              { label: t("attReasonLabel"), value: c.reason },
            ]}
          />
          {c.approval_request_id && approvals ? (
            <p>
              <Link to={`/approvals/${c.approval_request_id}`}>{t("attOpenApproval")}</Link>
            </p>
          ) : null}
        </SectionCard>
        <SectionCard title={t("attOriginalRecords")}>
          <RecordList records={c.records} zone={zone} />
        </SectionCard>
      </div>
      <WithdrawDialog
        correction={withdrawing}
        asManager={!query.data.mine}
        onClose={() => setWithdrawing(null)}
      />
    </Page>
  );
}
