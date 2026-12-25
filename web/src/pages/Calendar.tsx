import {
  calendarEventsCreate,
  calendarEventsDelete,
  calendarEventsGet,
  calendarEventsList,
  calendarEventsUpdate,
  calendarInvitations,
  calendarInviteesAdd,
  calendarInviteesRemove,
  calendarRespond,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  HelpCircle,
  Plus,
  X,
} from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";

import { ApiError, call } from "../api";
import {
  addDays,
  clockTime,
  monthKey,
  shiftMonth,
  monthTitle,
  useOrgZone,
} from "../attendanceData";
import {
  byDay,
  dayLong,
  dayNumber,
  dayShort,
  mondayOf,
  monthGrid,
  range,
  timeText,
  weekTitle,
  weekdayShort,
  zonedDate,
  type DayItems,
} from "../calendarData";
import { ChipList, PersonPicker } from "../components/CommBits";
import { Combobox } from "../components/Combobox";
import { ConfirmDialog } from "../components/Dialog";
import { downloadFrom, TextArea } from "../components/LeaveBits";
import { useToast } from "../components/Toast";
import {
  Button,
  ButtonLink,
  Chip,
  DetailList,
  EmptyState,
  ErrorBanner,
  Loading,
  Page,
  SectionCard,
  Segmented,
  SelectField,
  Switch,
  TextField,
  fieldError,
} from "../components/ui";
import {
  as,
  invitationsOn,
  isoToLocal,
  localToIso,
  useCommOn,
  type CalendarEvent,
  type CalendarFeed,
  type CalendarKind,
  type Invitation,
  type Occurrence,
  type Page as Paged,
} from "../commData";
import { useDepartments } from "../data";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { isOn } from "../workData";
import { NotFound } from "./Status";
import { FormProblem, useFormGuard } from "../components/formFocus";

const KIND_LABEL = {
  personal: "cmCalPersonal",
  organization: "cmCalOrganization",
  department: "cmCalDepartment",
} as const;

function useRefreshCalendar() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ["calendar"] });
}

function responseLabel(response: string | null): string {
  return response ? t(`cmResponse.${response}` as never) : "";
}

// --- one event in a list ---------------------------------------------------------------------------

function EventLink({ o, zone, day }: { o: Occurrence; zone: string; day: string }) {
  const time = timeText(o, zone);
  const where = o.calendar.kind === "department" ? (o.calendar.department ?? "") : "";
  return (
    <Link
      to={`/calendar/events/${o.id}`}
      className={`cal-event cal-${o.calendar.kind}${o.my_response === "declined" ? " cal-declined" : ""}`}
      aria-label={[
        o.title,
        time || t("cmAllDay"),
        dayLong(day),
        t(KIND_LABEL[o.calendar.kind]),
        responseLabel(o.my_response),
      ]
        .filter(Boolean)
        .join(", ")}
    >
      {time ? <span className="cal-time">{time.split(" – ")[0]}</span> : null}
      <span className="cal-title">{o.title}</span>
      {where ? <span className="sr-only">{where}</span> : null}
    </Link>
  );
}

function Extras({
  items,
  compact,
  day,
  onOpenDay,
}: {
  items: DayItems;
  compact?: boolean;
  day?: string;
  onOpenDay?: () => void;
}) {
  const holidays = items.holidays.map((h) => (
    <span key={h} className="cal-note cal-holiday">
      {t("cmHoliday", { name: h })}
    </span>
  ));
  const tasks = items.tasks.map((task) => (
    <Link key={task.id} to={task.link || `/tasks/${task.id}`} className="cal-note cal-task">
      {t("cmTaskDue", { title: task.title })}
    </Link>
  ));
  if (compact) {
    // Month cell: events come first (rendered by the caller), then holidays and task due dates,
    // then one line for everybody on leave that opens the day's list.
    return (
      <>
        {holidays}
        {tasks}
        {items.leave.length > 0 ? (
          <button
            type="button"
            className="cal-note cal-leave cal-leave-count"
            onClick={onOpenDay}
            aria-label={`${t("cmLeaveCount", { count: items.leave.length })}${day ? `, ${dayLong(day)}` : ""}`}
          >
            {t("cmLeaveCount", { count: items.leave.length })}
          </button>
        ) : null}
      </>
    );
  }
  return (
    <>
      {holidays}
      {tasks}
      {items.leave.map((l, i) => (
        <span key={`${l.employee_id}-${i}`} className="cal-note cal-leave">
          {t("cmOnLeave", { name: l.name })}
          {l.label ? <span className="sr-only"> ({l.label})</span> : null}
        </span>
      ))}
    </>
  );
}

// --- views -----------------------------------------------------------------------------------------

function MonthView({
  month,
  days,
  zone,
  today,
  onOpenWeek,
}: {
  month: string;
  days: Map<string, DayItems>;
  zone: string;
  today: string;
  onOpenWeek: (day: string) => void;
}) {
  const rows = monthGrid(month);
  const headers = rows[0] ?? [];
  return (
    <div
      className="table-wrap cal-month-wrap"
      role="region"
      aria-label={t("cmMonthGrid")}
      tabIndex={0}
    >
      <table className="cal-month">
        <thead>
          <tr>
            {headers.map((d) => (
              <th key={d} scope="col">
                {weekdayShort(d)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row[0]}>
              {row.map((day) => {
                const items = days.get(day);
                const outside = !day.startsWith(month);
                const events = items?.events ?? [];
                return (
                  <td
                    key={day}
                    className={`cal-cell${outside ? " cal-outside" : ""}${day === today ? " cal-today" : ""}`}
                  >
                    <button
                      type="button"
                      className="cal-daynum"
                      onClick={() => onOpenWeek(day)}
                      aria-label={`${dayLong(day)}${day === today ? `, ${t("today")}` : ""}`}
                    >
                      {dayNumber(day)}
                    </button>
                    <div className="cal-cell-items">
                      {events.slice(0, 3).map((o) => (
                        <EventLink key={`${o.id}-${o.start}`} o={o} zone={zone} day={day} />
                      ))}
                      {events.length > 3 ? (
                        <button
                          type="button"
                          className="link-button cal-more"
                          onClick={() => onOpenWeek(day)}
                        >
                          {t("cmMoreEvents", { count: events.length - 3 })}
                        </button>
                      ) : null}
                      {items ? (
                        <Extras items={items} compact day={day} onOpenDay={() => onOpenWeek(day)} />
                      ) : null}
                    </div>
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

function DayList({
  day,
  items,
  zone,
  today,
}: {
  day: string;
  items: DayItems | undefined;
  zone: string;
  today: string;
}) {
  const empty =
    !items ||
    (items.events.length === 0 &&
      items.holidays.length === 0 &&
      items.leave.length === 0 &&
      items.tasks.length === 0);
  return (
    <li className={`cal-day${day === today ? " cal-today" : ""}`}>
      <h3 className="cal-day-title">
        {dayShort(day)}
        {day === today ? <span className="chip chip-primary">{t("today")}</span> : null}
      </h3>
      {empty ? (
        <p className="muted">{t("cmNothingScheduled")}</p>
      ) : (
        <div className="cal-day-items">
          {items.events.map((o) => (
            <EventLink key={`${o.id}-${o.start}`} o={o} zone={zone} day={day} />
          ))}
          <Extras items={items} />
        </div>
      )}
    </li>
  );
}

function WeekView({
  start,
  days,
  zone,
  today,
}: {
  start: string;
  days: Map<string, DayItems>;
  zone: string;
  today: string;
}) {
  return (
    <ol className="cal-week" aria-label={t("cmWeekGrid", { range: weekTitle(start) })}>
      {range(start, addDays(start, 6)).map((day) => (
        <DayList key={day} day={day} items={days.get(day)} zone={zone} today={today} />
      ))}
    </ol>
  );
}

function AgendaView({
  start,
  length,
  days,
  zone,
  today,
}: {
  start: string;
  length: number;
  days: Map<string, DayItems>;
  zone: string;
  today: string;
}) {
  const shown = range(start, addDays(start, length - 1)).filter((d) => days.has(d));
  if (shown.length === 0)
    return (
      <EmptyState icon={CalendarDays} title={t("cmAgendaEmpty")} body={t("cmAgendaEmptyBody")} />
    );
  return (
    <ol className="cal-agenda" aria-label={t("cmAgenda")}>
      {shown.map((day) => (
        <DayList key={day} day={day} items={days.get(day)} zone={zone} today={today} />
      ))}
    </ol>
  );
}

// --- invitations -----------------------------------------------------------------------------------

function useRespond() {
  const refresh = useRefreshCalendar();
  const toast = useToast();
  return useMutation({
    mutationFn: (vars: { id: string; response: "accepted" | "declined" | "tentative" }) =>
      call(calendarRespond({ path: { event_id: vars.id }, body: { response: vars.response } })),
    onSuccess: async (_, vars) => {
      await refresh();
      toast(
        t("cmRespondedToast", { answer: t(`cmResponse.${vars.response}` as never).toLowerCase() }),
      );
    },
  });
}

function Invitations() {
  const zone = useOrgZone();
  const respond = useRespond();
  const list = useQuery({
    queryKey: ["calendar", "invitations", "pending"],
    queryFn: () =>
      call(calendarInvitations({ query: { response: "pending", page_size: 10 } })).then((r) =>
        as<Paged<Invitation>>(r),
      ),
    refetchInterval: 120_000,
  });
  const rows = list.data?.results ?? [];
  if (rows.length === 0) return null;
  return (
    <SectionCard title={t("cmInvitations")} description={t("cmInvitationsDescription")}>
      <ErrorBanner error={respond.error} />
      <ul className="cal-invites">
        {rows.map((i) => (
          <li key={i.id} className="cal-invite">
            <div>
              <Link to={`/calendar/events/${i.id}`} className="cal-invite-title">
                {i.title}
              </Link>
              <p className="muted">
                {i.recurrence !== "none"
                  ? t("cmRepeatsFrom", {
                      repeat: t(`cmRepeat.${i.recurrence}` as never),
                      date: dayShort(zonedDate(i.start, zone)),
                      time: i.all_day ? t("cmAllDay") : clockTime(i.start, zone),
                    })
                  : i.all_day
                    ? `${dayShort(i.start_date ?? zonedDate(i.start, zone))}, ${t("cmAllDay")}`
                    : `${dayShort(zonedDate(i.start, zone))}, ${clockTime(i.start, zone)}`}
                {i.organizer?.name ? ` · ${i.organizer.name}` : ""}
              </p>
            </div>
            <div className="form-actions">
              <Button
                icon={Check}
                onClick={() => respond.mutate({ id: i.id, response: "accepted" })}
                busy={respond.isPending && respond.variables?.id === i.id}
              >
                {t("cmAccept")}
                <span className="sr-only"> {i.title}</span>
              </Button>
              <Button
                icon={HelpCircle}
                onClick={() => respond.mutate({ id: i.id, response: "tentative" })}
              >
                {t("cmMaybe")}
                <span className="sr-only"> {i.title}</span>
              </Button>
              <Button icon={X} onClick={() => respond.mutate({ id: i.id, response: "declined" })}>
                {t("cmDecline")}
                <span className="sr-only"> {i.title}</span>
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}

// --- the page --------------------------------------------------------------------------------------

export function CalendarPage() {
  const { me } = useSession();
  const on = useCommOn().calendar;
  const zone = useOrgZone();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const today = zonedDate(new Date().toISOString(), zone);
  const view =
    (["month", "week", "agenda"] as const).find((v) => v === params.get("view")) ?? "month";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(params.get("date") ?? "")
    ? (params.get("date") as string)
    : today;
  const [overlays, setOverlays] = useState({ holidays: true, leave: true, tasks: true });
  const leaveOn = isOn(me, "leave");
  const tasksOn = isOn(me, "tasks");
  const month = monthKey(date);
  const agendaLength = 30;
  const from = view === "month" ? mondayOf(`${month}-01`) : view === "week" ? mondayOf(date) : date;
  const to =
    view === "month"
      ? (monthGrid(month).at(-1)?.at(-1) ?? from)
      : view === "week"
        ? addDays(from, 6)
        : addDays(from, agendaLength - 1);
  const sources = [
    "events",
    overlays.holidays ? "holidays" : "",
    overlays.leave && leaveOn ? "leave" : "",
    overlays.tasks && tasksOn ? "tasks" : "",
  ]
    .filter(Boolean)
    .join(",");
  const feed = useQuery({
    enabled: on,
    queryKey: ["calendar", "feed", { from, to, sources }],
    queryFn: () =>
      call(calendarEventsList({ query: { from, to, sources } })).then((r) => as<CalendarFeed>(r)),
  });
  const days = byDay(feed.data, zone);
  const [exportError, setExportError] = useState(false);

  function go(next: { view?: string; date?: string }) {
    setParams(
      (current) => {
        const p = new URLSearchParams(current);
        p.set("view", next.view ?? view);
        p.set("date", next.date ?? date);
        return p;
      },
      { replace: false },
    );
  }
  function step(by: number) {
    if (view === "month") go({ date: `${shiftMonth(month, by)}-01` });
    else if (view === "week") go({ date: addDays(date, 7 * by) });
    else go({ date: addDays(date, agendaLength * by) });
  }
  if (!on) return <NotFound />;
  const title =
    view === "month"
      ? monthTitle(month)
      : view === "week"
        ? weekTitle(mondayOf(date))
        : `${dayShort(date)} – ${dayShort(addDays(date, agendaLength - 1))}`;
  const mayCreate =
    can(me, "calendar.event.create") ||
    can(me, "calendar.organization.manage") ||
    can(me, "calendar.department.manage");
  return (
    <Page
      title={t("cmCalendar")}
      description={t("cmCalendarDescription", { zone })}
      actions={
        <>
          <Button
            icon={Download}
            onClick={() => {
              setExportError(false);
              downloadFrom("/api/v1/calendar/export.ics", "orgflow-calendar.ics")
                .then(() => toast(t("cmExportedToast")))
                .catch(() => setExportError(true));
            }}
          >
            {t("cmExport")}
          </Button>
          {mayCreate ? (
            <ButtonLink kind="primary" icon={Plus} to={`/calendar/events/new?date=${date}`}>
              {t("cmNewEvent")}
            </ButtonLink>
          ) : null}
        </>
      }
    >
      {exportError ? (
        <p role="alert" className="field-error">
          {t("downloadFailed")}
        </p>
      ) : null}
      {invitationsOn(me) ? <Invitations /> : null}
      <div className="cal-toolbar">
        <div className="cal-nav" role="group" aria-label={t("cmNavigate")}>
          <Button icon={ChevronLeft} aria-label={t("previous")} onClick={() => step(-1)} />
          <Button onClick={() => go({ date: today })}>{t("today")}</Button>
          <Button icon={ChevronRight} aria-label={t("next")} onClick={() => step(1)} />
        </div>
        <h2 className="cal-title-text" aria-live="polite">
          {title}
        </h2>
        <Segmented
          label={t("cmView")}
          name="calendar-view"
          value={view}
          onChange={(value) => go({ view: value })}
          options={[
            { value: "month", label: t("cmMonth") },
            { value: "week", label: t("cmWeek") },
            { value: "agenda", label: t("cmAgenda") },
          ]}
        />
      </div>
      <fieldset className="cal-overlays">
        <legend>{t("cmShowOnCalendar")}</legend>
        <Switch
          label={t("cmOverlayHolidays")}
          checked={overlays.holidays}
          onChange={(event) => setOverlays((o) => ({ ...o, holidays: event.target.checked }))}
        />
        {leaveOn ? (
          <Switch
            label={t("cmOverlayLeave")}
            checked={overlays.leave}
            onChange={(event) => setOverlays((o) => ({ ...o, leave: event.target.checked }))}
          />
        ) : null}
        {tasksOn ? (
          <Switch
            label={t("cmOverlayTasks")}
            checked={overlays.tasks}
            onChange={(event) => setOverlays((o) => ({ ...o, tasks: event.target.checked }))}
          />
        ) : null}
        <ul className="cal-legend" aria-label={t("cmLegend")}>
          <li className="cal-event cal-personal">{t("cmCalPersonal")}</li>
          <li className="cal-event cal-organization">{t("cmCalOrganization")}</li>
          <li className="cal-event cal-department">{t("cmCalDepartment")}</li>
        </ul>
      </fieldset>
      <ErrorBanner error={feed.error} />
      {feed.isPending ? (
        <Loading />
      ) : view === "month" ? (
        <MonthView
          month={month}
          days={days}
          zone={zone}
          today={today}
          onOpenWeek={(day) => go({ view: "week", date: day })}
        />
      ) : view === "week" ? (
        <WeekView start={from} days={days} zone={zone} today={today} />
      ) : (
        <AgendaView start={from} length={agendaLength} days={days} zone={zone} today={today} />
      )}
    </Page>
  );
}

// --- one event -------------------------------------------------------------------------------------

const REMINDERS = [0, 5, 10, 15, 30, 60, 120, 1440];

function reminderOptions() {
  return [
    { value: "", label: t("cmNoReminder") },
    ...REMINDERS.map((m) => ({
      value: String(m),
      label:
        m === 0
          ? t("cmAtStart")
          : m >= 1440
            ? t("cmDayBefore")
            : m >= 60
              ? t("cmHoursBefore", { count: m / 60 })
              : t("cmMinutesBefore", { count: m }),
    })),
  ];
}

function whenText(e: CalendarEvent, zone: string): string {
  if (e.all_day && e.start_date) {
    const last = e.end_date ?? e.start_date;
    return last === e.start_date
      ? dayLong(e.start_date)
      : `${dayLong(e.start_date)} – ${dayLong(last)}`;
  }
  const first = zonedDate(e.start, zone);
  const time = timeText(e, zone);
  return `${dayLong(first)}, ${time}`;
}

export function EventPage() {
  const { id = "" } = useParams();
  const { me } = useSession();
  const on = useCommOn().calendar;
  const zone = useOrgZone();
  const navigate = useNavigate();
  const toast = useToast();
  const refresh = useRefreshCalendar();
  const [confirm, setConfirm] = useState(false);
  const event = useQuery({
    enabled: on,
    queryKey: ["calendar", "event", id],
    queryFn: () =>
      call(calendarEventsGet({ path: { event_id: id } })).then((r) => as<CalendarEvent>(r)),
  });
  const respond = useRespond();
  const remind = useMutation({
    mutationFn: (value: string) =>
      call(
        calendarRespond({
          path: { event_id: id },
          body: { reminder_minutes: value === "" ? null : Number(value) },
        }),
      ),
    onSuccess: refresh,
  });
  const invite = useMutation({
    mutationFn: (userId: string) =>
      call(calendarInviteesAdd({ path: { event_id: id }, body: { user_ids: [userId] } })),
    onSuccess: refresh,
  });
  const uninvite = useMutation({
    mutationFn: (userId: string) =>
      call(calendarInviteesRemove({ path: { event_id: id, user_id: userId } })),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: () => call(calendarEventsDelete({ path: { event_id: id } })),
    onSuccess: async () => {
      await refresh();
      toast(t("cmEventDeleted"));
      navigate("/calendar");
    },
  });
  if (!on) return <NotFound />;
  if (event.isPending) return <Loading />;
  if (event.error instanceof ApiError && event.error.status === 404) return <NotFound />;
  const e = event.data;
  if (!e) return <ErrorBanner error={event.error} />;
  const invited = e.my_response !== null;
  const canInvite = e.can_invite && invitationsOn(me);
  return (
    <Page
      title={e.title}
      description={whenText(e, zone)}
      back={{ to: "/calendar", label: t("cmCalendar") }}
      actions={
        e.can_edit ? (
          <>
            <ButtonLink to={`/calendar/events/${e.id}/edit`}>{t("edit")}</ButtonLink>
            <Button kind="danger" onClick={() => setConfirm(true)}>
              {t("delete")}
            </Button>
          </>
        ) : e.source && /^\/(?!\/)/.test(e.source.link) ? (
          <ButtonLink to={e.source.link}>{t("cmSourceOpen")}</ButtonLink>
        ) : undefined
      }
    >
      <ErrorBanner error={respond.error ?? invite.error ?? uninvite.error ?? remind.error} />
      {invited && invitationsOn(me) ? (
        <SectionCard title={t("cmYourAnswer")}>
          <p role="status" className="cal-answer">
            {t("cmYouAnswered", { answer: responseLabel(e.my_response) })}
          </p>
          <div className="form-actions">
            {(["accepted", "tentative", "declined"] as const).map((r) => (
              <Button
                key={r}
                kind={e.my_response === r ? "primary" : "secondary"}
                aria-pressed={e.my_response === r}
                busy={respond.isPending && respond.variables?.response === r}
                onClick={() => respond.mutate({ id: e.id, response: r })}
              >
                {t(`cmAnswer.${r}` as never)}
              </Button>
            ))}
          </div>
          <SelectField
            label={t("cmMyReminder")}
            value={e.my_reminder_minutes === null ? "" : String(e.my_reminder_minutes)}
            onChange={(event) => remind.mutate(event.target.value)}
            options={reminderOptions()}
          />
        </SectionCard>
      ) : null}
      <SectionCard title={t("cmDetails")}>
        <DetailList
          rows={[
            { label: t("cmWhen"), value: whenText(e, zone) },
            {
              label: t("cmRepeats"),
              value:
                e.recurrence === "none"
                  ? ""
                  : `${t(`cmRepeat.${e.recurrence}` as never)}${e.recurrence_until ? ` ${t("cmUntil", { date: dayLong(e.recurrence_until) })}` : ""}`,
            },
            { label: t("cmWhere"), value: e.location },
            {
              label: t("cmCalendarKind"),
              value: `${t(KIND_LABEL[e.calendar.kind])}${e.calendar.department ? ` · ${e.calendar.department}` : ""}`,
            },
            { label: t("cmOrganizer"), value: e.organizer?.name },
            {
              label: t("cmReminder"),
              value:
                e.reminder_minutes === null
                  ? ""
                  : (reminderOptions().find((o) => o.value === String(e.reminder_minutes))?.label ??
                    ""),
            },
          ]}
        />
        {e.description ? <p className="cal-description">{e.description}</p> : null}
      </SectionCard>
      {e.invitees.length > 0 || canInvite ? (
        <SectionCard title={t("cmInvited", { count: e.invitees.length })}>
          {canInvite ? (
            <PersonPicker
              label={t("cmInvitePerson")}
              source="calendar"
              exclude={new Set(e.invitees.map((i) => i.id))}
              onPick={(p) => invite.mutate(p.id)}
            />
          ) : null}
          <ul className="cal-invitees">
            {e.invitees.map((i) => (
              <li key={i.id}>
                <span>{i.name}</span>
                <Chip tone={i.response === "accepted" ? "primary" : "quiet"}>
                  {responseLabel(i.response)}
                </Chip>
                {canInvite ? (
                  <Button
                    icon={X}
                    aria-label={t("cmUninvite", { name: i.name })}
                    onClick={() => uninvite.mutate(i.id)}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        </SectionCard>
      ) : null}
      <ConfirmDialog
        open={confirm}
        title={t("cmDeleteEventTitle", { name: e.title })}
        body={t("cmDeleteEventBody")}
        confirmLabel={t("delete")}
        danger
        busy={remove.isPending}
        onConfirm={() => remove.mutate()}
        onCancel={() => setConfirm(false)}
      />
    </Page>
  );
}

// --- writing an event ------------------------------------------------------------------------------

function EventForm({ existing, date }: { existing: CalendarEvent | null; date: string }) {
  const formGuard = useFormGuard();
  const { me } = useSession();
  const zone = useOrgZone();
  const navigate = useNavigate();
  const toast = useToast();
  const refresh = useRefreshCalendar();
  const departments = useDepartments();
  const kinds: { value: CalendarKind; label: string }[] = [
    ...(can(me, "calendar.event.create")
      ? [{ value: "personal" as const, label: t("cmCalPersonal") }]
      : []),
    ...(can(me, "calendar.organization.manage")
      ? [{ value: "organization" as const, label: t("cmCalOrganization") }]
      : []),
    ...(can(me, "calendar.department.manage")
      ? [{ value: "department" as const, label: t("cmCalDepartment") }]
      : []),
  ];
  const [title, setTitle] = useState(existing?.title ?? "");
  const [kind, setKind] = useState<CalendarKind>(
    existing?.calendar.kind ?? kinds[0]?.value ?? "personal",
  );
  const [department, setDepartment] = useState(existing?.calendar.department_id ?? "");
  const [allDay, setAllDay] = useState(existing?.all_day ?? false);
  const [start, setStart] = useState(
    existing && !existing.all_day ? isoToLocal(existing.start, zone) : `${date}T09:00`,
  );
  const [end, setEnd] = useState(
    existing && !existing.all_day ? isoToLocal(existing.end, zone) : `${date}T10:00`,
  );
  const [firstDay, setFirstDay] = useState(existing?.start_date ?? date);
  const [lastDay, setLastDay] = useState(existing?.end_date ?? existing?.start_date ?? date);
  const [repeat, setRepeat] = useState<string>(existing?.recurrence ?? "none");
  const [until, setUntil] = useState(existing?.recurrence_until ?? "");
  const [location, setLocation] = useState(existing?.location ?? "");
  const [description, setDescription] = useState(existing?.description ?? "");
  const [reminder, setReminder] = useState(
    existing?.reminder_minutes === null || existing?.reminder_minutes === undefined
      ? ""
      : String(existing.reminder_minutes),
  );
  const [people, setPeople] = useState<{ id: string; name: string }[]>([]);
  const save = useMutation({
    mutationFn: () => {
      const body = {
        title,
        description,
        location,
        calendar: kind,
        department_id: kind === "department" ? department : undefined,
        all_day: allDay,
        ...(allDay
          ? { start_date: firstDay, end_date: lastDay }
          : { start: localToIso(start, zone), end: localToIso(end, zone) }),
        recurrence: { kind: repeat as "none", until: repeat === "none" || !until ? null : until },
        reminder_minutes: reminder === "" ? null : Number(reminder),
        ...(existing ? {} : { invitee_ids: people.map((p) => p.id) }),
      };
      return existing
        ? call(calendarEventsUpdate({ path: { event_id: existing.id }, body }))
        : call(calendarEventsCreate({ body }));
    },
    onSuccess: async (saved) => {
      await refresh();
      toast(existing ? t("cmEventSaved") : t("cmEventCreated"));
      navigate(`/calendar/events/${as<CalendarEvent>(saved).id}`);
    },
  });
  return (
    <Page
      title={existing ? t("cmEditEvent") : t("cmNewEvent")}
      description={t("cmTimesIn", { zone })}
      back={{ to: existing ? `/calendar/events/${existing.id}` : "/calendar", label: t("back") }}
    >
      <form
        className="form-stack cm-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (
            !formGuard.check([
              [!!title.trim(), t("needTitle")],
              [kind !== "department" || !!department, t("needDepartment")],
            ])
          )
            return;
          save.mutate();
        }}
      >
        <ErrorBanner error={save.error} />
        <TextField
          label={t("cmEventTitle")}
          value={title}
          maxLength={200}
          required
          onChange={(event) => setTitle(event.target.value)}
          error={fieldError(save.error, "title")}
        />
        {kinds.length > 1 && !existing ? (
          <SelectField
            label={t("cmCalendarKind")}
            value={kind}
            onChange={(event) => setKind(event.target.value as CalendarKind)}
            options={kinds}
          />
        ) : null}
        {kind === "department" ? (
          <Combobox
            label={t("department")}
            options={(departments.data ?? []).map((d) => ({ value: d.id, label: d.name }))}
            value={department}
            onChange={setDepartment}
            placeholder={t("choose")}
            error={fieldError(save.error, "department_id")}
          />
        ) : null}
        <Switch
          label={t("cmAllDay")}
          checked={allDay}
          onChange={(event) => setAllDay(event.target.checked)}
        />
        {allDay ? (
          <div className="form-row">
            <TextField
              label={t("cmFirstDay")}
              type="date"
              value={firstDay}
              onChange={(event) => setFirstDay(event.target.value)}
              error={fieldError(save.error, "start_date")}
            />
            <TextField
              label={t("cmLastDay")}
              type="date"
              value={lastDay}
              min={firstDay}
              onChange={(event) => setLastDay(event.target.value)}
              error={fieldError(save.error, "end_date")}
            />
          </div>
        ) : (
          <div className="form-row">
            <TextField
              label={t("cmStarts")}
              type="datetime-local"
              value={start}
              onChange={(event) => setStart(event.target.value)}
              error={fieldError(save.error, "start")}
            />
            <TextField
              label={t("cmEnds")}
              type="datetime-local"
              value={end}
              min={start}
              onChange={(event) => setEnd(event.target.value)}
              error={fieldError(save.error, "end")}
            />
          </div>
        )}
        <div className="form-row">
          <SelectField
            label={t("cmRepeats")}
            value={repeat}
            onChange={(event) => setRepeat(event.target.value)}
            options={(["none", "daily", "weekly", "monthly"] as const).map((r) => ({
              value: r,
              label: t(`cmRepeat.${r}` as never),
            }))}
          />
          {repeat !== "none" ? (
            <TextField
              label={t("cmRepeatUntil")}
              type="date"
              value={until}
              hint={t("cmRepeatUntilHint")}
              onChange={(event) => setUntil(event.target.value)}
              error={
                fieldError(save.error, "recurrence.until") ?? fieldError(save.error, "recurrence")
              }
            />
          ) : null}
        </div>
        <TextField
          label={t("cmWhere")}
          value={location}
          maxLength={200}
          onChange={(event) => setLocation(event.target.value)}
        />
        <TextArea
          label={t("cmDescription")}
          value={description}
          rows={4}
          onChange={(event) => setDescription(event.target.value)}
        />
        <SelectField
          label={t("cmReminder")}
          value={reminder}
          onChange={(event) => setReminder(event.target.value)}
          options={reminderOptions()}
        />
        {!existing && invitationsOn(me) ? (
          <div className="cm-audience">
            <PersonPicker
              label={t("cmInvitePerson")}
              source="calendar"
              exclude={new Set(people.map((p) => p.id))}
              onPick={(p) => setPeople((all) => [...all, { id: p.id, name: p.name }])}
            />
            <ChipList
              label={t("cmChosenInvitees")}
              items={people}
              onRemove={(id) => setPeople((all) => all.filter((p) => p.id !== id))}
              onRestore={(item) => setPeople((all) => [...all, item])}
            />
          </div>
        ) : null}
        <div className="form-actions form-actions-end">
          <ButtonLink to={existing ? `/calendar/events/${existing.id}` : "/calendar"}>
            {t("cancel")}
          </ButtonLink>
          <FormProblem problem={formGuard.problem} />
          <Button type="submit" kind="primary" busy={save.isPending}>
            {t("save")}
          </Button>
        </div>
      </form>
    </Page>
  );
}

export function EventEditor() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const on = useCommOn().calendar;
  const zone = useOrgZone();
  const { me } = useSession();
  const today = zonedDate(new Date().toISOString(), zone);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(params.get("date") ?? "")
    ? (params.get("date") as string)
    : today;
  const event = useQuery({
    enabled: on && Boolean(id),
    queryKey: ["calendar", "event", id],
    queryFn: () =>
      call(calendarEventsGet({ path: { event_id: id ?? "" } })).then((r) => as<CalendarEvent>(r)),
  });
  if (!on) return <NotFound />;
  const mayCreate =
    can(me, "calendar.event.create") ||
    can(me, "calendar.organization.manage") ||
    can(me, "calendar.department.manage");
  if (!id) return mayCreate ? <EventForm existing={null} date={date} /> : <NotFound />;
  if (event.isPending) return <Loading />;
  if (!event.data?.can_edit) return <NotFound />;
  return <EventForm key={event.data.id} existing={event.data} date={date} />;
}
