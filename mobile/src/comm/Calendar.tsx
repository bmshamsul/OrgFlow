/** Calendar on the phone: a month grid and an agenda of the next 30 days, holidays, leave and task
 * due dates as switchable overlays, invitations to answer, an event with its invitees and an
 * editor with repetition. Times are shown and typed in the organization's time zone. */
import {
  calendarEventsCreate,
  calendarEventsDelete,
  calendarEventsUpdate,
  calendarExport,
  calendarInviteesAdd,
  calendarInviteesRemove,
  calendarRespond,
} from "@orgflow/api-client";
import { router, useLocalSearchParams } from "expo-router";
import {
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Plus,
} from "lucide-react-native";
import { useState } from "react";
import { Pressable, Share, StyleSheet, View } from "react-native";

import { call, errorText, fieldErrors, useLoad, type Outcome } from "../admin/api";
import { departmentOptions, useDepartments } from "../admin/data";
import { moduleOn } from "../admin/permissions";
import {
  addDays,
  addMonths,
  clock,
  daysInMonth,
  longDate,
  monthGrid,
  monthTitle,
  parseTime,
  dateIn,
} from "../attendance/model";
import { routeForLink } from "../features";
import { useSession } from "../SessionContext";
import { t, type MessageKey } from "../strings";
import { space, useTheme } from "../theme";
import {
  Button,
  Chip,
  ConfirmDialog,
  DateField,
  ErrorText,
  Fab,
  ListGroup,
  ListRow,
  PageHeader,
  Picker,
  PickerField,
  Screen,
  SectionCard,
  SegmentedControl,
  Skeleton,
  Snackbar,
  StatusPill,
  SwitchRow,
  TextField,
  Txt,
} from "../ui";
import { commAccess } from "./access";
import { ccall, loadEvent, loadFeed, loadInvitations } from "./api";
import { ChosenList, DateTimeField, PersonSearch, useRefreshOnFocus, useZone } from "./Bits";
import {
  REMINDERS,
  byDay,
  isoToParts,
  localToIso,
  timeText,
  type Answer,
  type CalendarEvent,
  type CalendarFeed,
  type CalendarKind,
  type DayItems,
  type Invitation,
  type Occurrence,
  type Page,
  type PersonRef,
} from "./model";
import { useCommSummary } from "./Summary";

const AGENDA_DAYS = 30;
const openEvent = (id: string) => router.push({ pathname: "/calendar/event/[id]", params: { id } });

const responseLabel = (r: string) => t(`cmResponse.${r}` as MessageKey);
const answerLabel = (a: Answer) =>
  a === "accepted" ? t("cmAccept") : a === "tentative" ? t("cmMaybe") : t("cmDecline");
const ANSWERS: Answer[] = ["accepted", "tentative", "declined"];

function reminderLabel(m: number): string {
  if (m === 0) return t("cmAtStart");
  if (m >= 1440) return t("cmDayBefore");
  if (m === 60) return t("cmHourBefore");
  if (m > 60) return t("cmHoursBefore", { count: m / 60 });
  return t("cmMinutesBefore", { count: m });
}

const reminderOptions = () => [
  { key: "none", label: t("cmNoReminder") },
  ...REMINDERS.map((m) => ({ key: String(m), label: reminderLabel(m) })),
];

function whenText(e: Occurrence, zone: string): string {
  if (e.all_day) {
    const first = e.start_date ?? dateIn(e.start, zone);
    const last = e.end_date ?? first;
    return `${t("cmAllDay")}, ${longDate(first)}${last !== first ? ` – ${longDate(last)}` : ""}`;
  }
  const day = dateIn(e.start, zone);
  const endDay = dateIn(e.end, zone);
  return endDay === day
    ? `${longDate(day)}, ${timeText(e, zone)}`
    : `${longDate(day)} ${clock(e.start, zone)} – ${longDate(endDay)} ${clock(e.end, zone)}`;
}

export function useRespond() {
  const { refresh } = useCommSummary();
  return async (id: string, response: Answer): Promise<Outcome<unknown>> => {
    const result = await ccall(calendarRespond({ path: { event_id: id }, body: { response } }));
    refresh();
    return result;
  };
}

// --- one event row -----------------------------------------------------------------------------

function EventRow({ e, zone, day }: { e: Occurrence; zone: string; day?: string }) {
  const parts = [
    e.all_day ? t("cmAllDay") : timeText(e, zone),
    e.location || undefined,
    t(`cmCal.${e.calendar.kind}` as MessageKey),
  ].filter(Boolean);
  return (
    <ListRow
      icon={CalendarDays}
      title={e.title}
      subtitle={parts.join(" · ")}
      trailing={
        e.my_response === "pending" ? (
          <StatusPill label={responseLabel("pending")} tone="warning" />
        ) : undefined
      }
      onPress={() => openEvent(e.id)}
      testID={`event-${e.id}${day ? `-${day}` : ""}`}
    />
  );
}

function DayList({ day, items, zone }: { day: string; items: DayItems | undefined; zone: string }) {
  // Everybody on leave is one line ("N on leave"); pressing it lists the names.
  const theme = useTheme();
  const [leaveOpen, setLeaveOpen] = useState(false);
  const empty =
    !items ||
    (items.events.length === 0 &&
      items.holidays.length === 0 &&
      items.leave.length === 0 &&
      items.tasks.length === 0);
  return (
    <SectionCard title={longDate(day)} padded={false} testID={`day-list-${day}`}>
      {empty ? (
        <View style={styles.pad}>
          <Txt variant="body" tone="secondary" testID="day-empty">
            {t("cmNothingScheduled")}
          </Txt>
        </View>
      ) : (
        <ListGroup>
          {items.events.map((e) => (
            <EventRow key={`${e.id}-${e.start}`} e={e} zone={zone} day={day} />
          ))}
          {items.holidays.map((h) => (
            <ListRow key={`h-${h}`} title={t("cmHoliday", { name: h })} />
          ))}
          {items.tasks.map((task) => (
            <ListRow key={`t-${task.id}`} title={t("cmTaskDue", { title: task.title })} />
          ))}
          {items.leave.length > 0 ? (
            <ListRow
              title={t("cmLeaveCount", { count: items.leave.length })}
              onPress={() => setLeaveOpen((open) => !open)}
              chevron={false}
              expanded={leaveOpen}
              trailing={
                leaveOpen ? (
                  <ChevronUp size={20} strokeWidth={1.75} color={theme.textMuted} />
                ) : (
                  <ChevronDown size={20} strokeWidth={1.75} color={theme.textMuted} />
                )
              }
              testID={`leave-count-${day}`}
            />
          ) : null}
          {leaveOpen
            ? items.leave.map((l) => (
                <ListRow
                  key={`l-${l.employee_id}-${l.start_date}`}
                  title={l.name}
                  subtitle={l.label}
                />
              ))
            : null}
        </ListGroup>
      )}
    </SectionCard>
  );
}

// --- invitations -------------------------------------------------------------------------------

function InvitationsCard({ zone }: { zone: string }) {
  const loaded = useLoad<Page<Invitation>>(() => loadInvitations("pending"), "invitations");
  const respond = useRespond();
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  useRefreshOnFocus(loaded.reload);
  const rows = loaded.data?.results ?? [];
  if (rows.length === 0 && !message) return null;
  return (
    <SectionCard title={t("cmInvitations")} padded={false} testID="invitations">
      <View style={styles.pad}>
        <Txt variant="secondary" tone="secondary">
          {t("cmInvitationsDescription")}
        </Txt>
        {message ? (
          <Txt variant="secondary" tone="success" testID="invitation-done">
            {message}
          </Txt>
        ) : null}
        {error ? <ErrorText>{error}</ErrorText> : null}
      </View>
      {rows.map((i) => (
        <View key={i.id} testID={`invitation-${i.id}`}>
          <ListRow
            icon={CalendarDays}
            title={i.title}
            subtitle={`${whenText(i, zone)}${i.organizer ? ` · ${i.organizer.name}` : ""}`}
            onPress={() => openEvent(i.id)}
            testID={`invitation-open-${i.id}`}
          />
          <View style={styles.answers}>
            {ANSWERS.map((a) => (
              <Button
                key={a}
                label={answerLabel(a)}
                kind={a === "accepted" ? "filled" : "outlined"}
                fullWidth={false}
                onPress={() =>
                  void respond(i.id, a).then((r) => {
                    if (!r.ok) setError(errorText(r));
                    else {
                      setError("");
                      setMessage(t("cmRespondedToast", { answer: answerLabel(a).toLowerCase() }));
                      loaded.reload();
                    }
                  })
                }
                testID={`invitation-${a}-${i.id}`}
              />
            ))}
          </View>
        </View>
      ))}
    </SectionCard>
  );
}

// --- the calendar ------------------------------------------------------------------------------

function MonthGrid({
  month,
  days,
  selected,
  today,
  onSelect,
}: {
  month: string;
  days: Map<string, DayItems>;
  selected: string;
  today: string;
  onSelect: (day: string) => void;
}) {
  const theme = useTheme();
  const weekdays = [
    t("cmWeekMon"),
    t("cmWeekTue"),
    t("cmWeekWed"),
    t("cmWeekThu"),
    t("cmWeekFri"),
    t("cmWeekSat"),
    t("cmWeekSun"),
  ];
  return (
    <View testID="month-grid" accessibilityLabel={monthTitle(month)}>
      <View style={styles.weekRow}>
        {weekdays.map((w, i) => (
          <Txt key={i} variant="caption" tone="muted" style={styles.cell}>
            {w}
          </Txt>
        ))}
      </View>
      {monthGrid(month).map((week, wi) => (
        <View key={wi} style={styles.weekRow}>
          {week.map((day, di) => {
            if (!day) return <View key={di} style={styles.cell} />;
            const items = days.get(day);
            const count = (items?.events.length ?? 0) + (items?.tasks.length ?? 0);
            const special = Boolean(items?.holidays.length || items?.leave.length);
            const chosen = day === selected;
            return (
              <Pressable
                key={di}
                accessibilityRole="button"
                accessibilityLabel={`${longDate(day)}${count ? `, ${t(count === 1 ? "cmEventsOne" : "cmEventsMany", { count })}` : ""}${items?.holidays.length ? `, ${items.holidays.join(", ")}` : ""}`}
                accessibilityState={{ selected: chosen }}
                onPress={() => onSelect(day)}
                testID={`day-${day}`}
                style={[
                  styles.cell,
                  styles.day,
                  chosen && { backgroundColor: theme.primarySubtle, borderColor: theme.primary },
                  day === today && !chosen && { borderColor: theme.borderStrong },
                ]}
              >
                <Txt variant="label" tone={chosen ? "primary" : "text"}>
                  {Number(day.slice(8))}
                </Txt>
                <View style={styles.dots}>
                  {count > 0 ? (
                    <View style={[styles.dot, { backgroundColor: theme.primary }]} />
                  ) : null}
                  {special ? (
                    <View style={[styles.dot, { backgroundColor: theme.warning }]} />
                  ) : null}
                </View>
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

export function CalendarScreen() {
  const { me } = useSession();
  const access = commAccess(me);
  const zone = useZone();
  const today = dateIn(new Date().toISOString(), zone);
  const [view, setView] = useState("month");
  const [month, setMonth] = useState(today.slice(0, 7));
  const [selected, setSelected] = useState(today);
  const [overlays, setOverlays] = useState({ holidays: true, leave: true, tasks: true });
  const leaveOn = moduleOn(me, "leave");
  const tasksOn = moduleOn(me, "tasks");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const from = view === "month" ? `${month}-01` : today;
  const to =
    view === "month"
      ? `${month}-${String(daysInMonth(month)).padStart(2, "0")}`
      : addDays(today, AGENDA_DAYS - 1);
  const sources = [
    "events",
    overlays.holidays ? "holidays" : "",
    overlays.leave && leaveOn ? "leave" : "",
    overlays.tasks && tasksOn ? "tasks" : "",
  ]
    .filter(Boolean)
    .join(",");
  const feed = useLoad<CalendarFeed>(
    () => loadFeed(from, to, sources),
    `feed:${from}:${to}:${sources}`,
  );
  useRefreshOnFocus(feed.reload);
  const days = byDay(feed.data, zone);
  const agendaDays = [...days.keys()].filter((d) => d >= from && d <= to).sort();

  async function exportFile() {
    setError("");
    const result = await call(calendarExport({ query: {} }));
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    const text = result.data as unknown;
    if (typeof text !== "string") {
      setError(t("cmOpenFailed"));
      return;
    }
    await Share.share({ message: text, title: "orgflow-calendar.ics" });
    setMessage(t("cmExported"));
  }

  const go = (delta: number) => {
    const next = addMonths(month, delta);
    setMonth(next);
    setSelected(next === today.slice(0, 7) ? today : `${next}-01`);
  };

  return (
    <Screen
      testID="calendar"
      refreshing={false}
      onRefresh={feed.reload}
      overlay={
        <>
          {access.eventCreate ? (
            <Fab
              label={t("cmNewEvent")}
              icon={Plus}
              onPress={() =>
                router.push({ pathname: "/calendar/events/new", params: { date: selected } })
              }
              testID="event-new"
            />
          ) : null}
          <Snackbar message={message} onDismiss={() => setMessage("")} testID="calendar-toast" />
        </>
      }
    >
      {access.invitations ? <InvitationsCard zone={zone} /> : null}
      <SegmentedControl
        value={view}
        onChange={setView}
        segments={[
          { key: "month", label: t("cmMonth"), testID: "calendar-view-month" },
          { key: "agenda", label: t("cmAgenda"), testID: "calendar-view-agenda" },
        ]}
      />
      {error ? <ErrorText testID="calendar-error">{error}</ErrorText> : null}
      {feed.failed && !feed.data ? (
        <View style={styles.pad}>
          <ErrorText>{t("loadFailed")}</ErrorText>
          <Button label={t("retry")} kind="outlined" onPress={feed.reload} />
        </View>
      ) : null}
      {view === "month" ? (
        <>
          <View style={styles.nav}>
            <Button
              label={t("cmPrevious")}
              kind="outlined"
              icon={ChevronLeft}
              fullWidth={false}
              onPress={() => go(-1)}
              testID="calendar-previous"
            />
            <Txt variant="sectionTitle" style={styles.navTitle} testID="calendar-month">
              {monthTitle(month)}
            </Txt>
            <Button
              label={t("cmNext")}
              kind="outlined"
              icon={ChevronRight}
              fullWidth={false}
              onPress={() => go(1)}
              testID="calendar-next"
            />
          </View>
          <SectionCard>
            <MonthGrid
              month={month}
              days={days}
              selected={selected}
              today={today}
              onSelect={setSelected}
            />
          </SectionCard>
          {feed.data || !feed.loading ? (
            <DayList key={selected} day={selected} items={days.get(selected)} zone={zone} />
          ) : (
            <Skeleton height={80} />
          )}
        </>
      ) : agendaDays.length === 0 ? (
        feed.loading ? (
          <Skeleton height={80} />
        ) : (
          <SectionCard>
            <Txt variant="sectionTitle">{t("cmAgendaEmpty")}</Txt>
            <Txt variant="body" tone="secondary" testID="agenda-empty">
              {t("cmAgendaEmptyBody")}
            </Txt>
          </SectionCard>
        )
      ) : (
        agendaDays.map((day) => <DayList key={day} day={day} items={days.get(day)} zone={zone} />)
      )}
      <SectionCard title={t("cmShowOnCalendar")}>
        <SwitchRow
          label={t("cmOverlayHolidays")}
          value={overlays.holidays}
          onChange={(v) => setOverlays((o) => ({ ...o, holidays: v }))}
          testID="overlay-holidays"
        />
        {leaveOn ? (
          <SwitchRow
            label={t("cmOverlayLeave")}
            value={overlays.leave}
            onChange={(v) => setOverlays((o) => ({ ...o, leave: v }))}
            testID="overlay-leave"
          />
        ) : null}
        {tasksOn ? (
          <SwitchRow
            label={t("cmOverlayTasks")}
            value={overlays.tasks}
            onChange={(v) => setOverlays((o) => ({ ...o, tasks: v }))}
            testID="overlay-tasks"
          />
        ) : null}
      </SectionCard>
      <Button
        label={t("cmExport")}
        kind="outlined"
        onPress={() => void exportFile()}
        testID="calendar-export"
      />
    </Screen>
  );
}

// --- one event ---------------------------------------------------------------------------------

export function EventScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const key = String(id);
  const zone = useZone();
  const loaded = useLoad<CalendarEvent>(() => loadEvent(key), `event:${key}`);
  const respond = useRespond();
  const [reminderOpen, setReminderOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  useRefreshOnFocus(loaded.reload);
  const e = loaded.data;
  if (!e)
    return (
      <Screen testID="event">
        {loaded.failed ? (
          <>
            <ErrorText>{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={loaded.reload} />
          </>
        ) : (
          <Skeleton height={200} />
        )}
      </Screen>
    );
  const after = (result: Outcome<unknown>, done?: string) => {
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    setError("");
    if (done) setMessage(done);
    loaded.reload();
  };
  const myReminder = e.my_reminder_minutes ?? e.reminder_minutes;
  return (
    <Screen
      testID="event"
      refreshing={false}
      onRefresh={loaded.reload}
      overlay={<Snackbar message={message} onDismiss={() => setMessage("")} testID="event-toast" />}
    >
      <PageHeader
        icon={CalendarDays}
        title={e.title}
        subtitle={whenText(e, zone)}
        testID="event-header"
      >
        <Chip label={t(`cmCal.${e.calendar.kind}` as MessageKey)} />
        {e.recurrence !== "none" ? (
          <Chip label={t(`cmRepeat.${e.recurrence}` as MessageKey)} />
        ) : null}
      </PageHeader>
      {error ? <ErrorText testID="event-error">{error}</ErrorText> : null}
      {e.my_response !== null ? (
        <SectionCard title={t("cmYourAnswer")}>
          <Txt variant="body" testID="event-my-response">
            {responseLabel(e.my_response)}
          </Txt>
          <View style={styles.answers}>
            {ANSWERS.map((a) => (
              <Button
                key={a}
                label={answerLabel(a)}
                kind={e.my_response === a ? "filled" : "outlined"}
                fullWidth={false}
                onPress={() =>
                  void respond(key, a).then((r) =>
                    after(r, t("cmRespondedToast", { answer: answerLabel(a).toLowerCase() })),
                  )
                }
                testID={`event-respond-${a}`}
              />
            ))}
          </View>
          <PickerField
            label={t("cmMyReminder")}
            value={
              myReminder === null || myReminder === undefined
                ? t("cmNoReminder")
                : reminderLabel(myReminder)
            }
            onPress={() => setReminderOpen(true)}
            testID="event-my-reminder"
          />
          <Picker
            visible={reminderOpen}
            title={t("cmMyReminder")}
            options={reminderOptions()}
            selected={myReminder === null || myReminder === undefined ? "none" : String(myReminder)}
            onClose={() => setReminderOpen(false)}
            onSelect={(choice) => {
              setReminderOpen(false);
              if (!choice) return;
              void ccall(
                calendarRespond({
                  path: { event_id: key },
                  body: { reminder_minutes: choice === "none" ? null : Number(choice) },
                }),
              ).then((r) => after(r));
            }}
            testID="event-my-reminder-picker"
          />
        </SectionCard>
      ) : null}
      <SectionCard title={t("cmDetails")} padded={false}>
        <ListGroup>
          <ListRow title={t("cmWhen")} value={whenText(e, zone)} />
          {e.location ? <ListRow title={t("cmWhere")} value={e.location} /> : null}
          {e.recurrence !== "none" ? (
            <ListRow
              title={t("cmRepeats")}
              value={`${t(`cmRepeat.${e.recurrence}` as MessageKey)}${e.recurrence_until ? ` ${t("cmUntil", { date: longDate(e.recurrence_until) })}` : ""}`}
            />
          ) : null}
          {e.organizer ? <ListRow title={t("cmOrganizer")} value={e.organizer.name} /> : null}
          {e.reminder_minutes !== null ? (
            <ListRow title={t("cmReminder")} value={reminderLabel(e.reminder_minutes)} />
          ) : null}
          {e.description ? <ListRow title={t("cmDescription")} value={e.description} /> : null}
        </ListGroup>
      </SectionCard>
      {e.invitees.length > 0 || e.can_invite ? (
        <SectionCard title={t("cmInvited", { count: e.invitees.length })} padded={false}>
          <ListGroup>
            {e.invitees.map((i) => (
              <View key={i.id}>
                <ListRow
                  title={i.name}
                  subtitle={i.job_title || undefined}
                  trailing={
                    <StatusPill
                      label={responseLabel(i.response)}
                      tone={
                        i.response === "accepted"
                          ? "success"
                          : i.response === "declined"
                            ? "danger"
                            : i.response === "tentative"
                              ? "warning"
                              : "neutral"
                      }
                    />
                  }
                  testID={`invitee-${i.id}`}
                />
                {e.can_invite ? (
                  <View style={styles.rowAction}>
                    <Button
                      label={t("cmUninvite", { name: i.name })}
                      kind="text"
                      fullWidth={false}
                      onPress={() =>
                        void ccall(
                          calendarInviteesRemove({ path: { event_id: key, user_id: i.id } }),
                        ).then((r) => after(r))
                      }
                      testID={`uninvite-${i.id}`}
                    />
                  </View>
                ) : null}
              </View>
            ))}
          </ListGroup>
          {e.can_invite ? (
            <View style={styles.pad}>
              <PersonSearch
                label={t("cmInvitePerson")}
                source="calendar"
                exclude={new Set(e.invitees.map((i) => i.id))}
                onPick={(p) =>
                  void ccall(
                    calendarInviteesAdd({ path: { event_id: key }, body: { user_ids: [p.id] } }),
                  ).then((r) => after(r))
                }
                testID="event-invite"
              />
            </View>
          ) : null}
        </SectionCard>
      ) : null}
      {!e.can_edit && e.source ? (
        <SectionCard>
          {routeForLink(e.source.link) ? (
            <Button
              label={t("cmSourceOpen")}
              kind="outlined"
              onPress={() => router.push(routeForLink(e.source?.link ?? "") as never)}
              testID="event-source"
            />
          ) : null}
        </SectionCard>
      ) : null}
      {e.can_edit ? (
        <SectionCard>
          <Button
            label={t("cmEditEvent")}
            kind="outlined"
            onPress={() => router.push({ pathname: "/calendar/events/edit", params: { id: key } })}
            testID="event-edit"
          />
          <Button
            label={t("delete")}
            kind="danger"
            onPress={() => {
              setError("");
              setConfirm(true);
            }}
            testID="event-delete"
          />
        </SectionCard>
      ) : null}
      <ConfirmDialog
        visible={confirm}
        title={t("cmDeleteEventTitle", { name: e.title })}
        body={t("cmDeleteEventBody")}
        confirmLabel={t("delete")}
        danger
        busy={busy}
        error={error}
        onConfirm={() => {
          setBusy(true);
          void ccall(calendarEventsDelete({ path: { event_id: key } })).then((r) => {
            setBusy(false);
            if (!r.ok) {
              setError(errorText(r));
              return;
            }
            setConfirm(false);
            router.back();
          });
        }}
        onCancel={() => setConfirm(false)}
        testID="event-delete-confirm"
      />
    </Screen>
  );
}

// --- the editor --------------------------------------------------------------------------------

export function EventEditor() {
  const { id, date } = useLocalSearchParams<{ id?: string; date?: string }>();
  const key = id ? String(id) : "";
  const loaded = useLoad<CalendarEvent>(() => loadEvent(key), `edit-event:${key}`, Boolean(key));
  if (key && !loaded.data)
    return (
      <Screen testID="event-editor">
        {loaded.failed ? <ErrorText>{t("loadFailed")}</ErrorText> : <Skeleton height={200} />}
      </Screen>
    );
  return <EventForm existing={loaded.data} date={date ? String(date) : ""} />;
}

function EventForm({ existing, date }: { existing: CalendarEvent | null; date: string }) {
  const { me } = useSession();
  const access = commAccess(me);
  const zone = useZone();
  const { refresh } = useCommSummary();
  const departments = useDepartments();
  const day = date || dateIn(new Date().toISOString(), zone);
  const kinds: CalendarKind[] = [
    ...(access.personalEvents ? (["personal"] as const) : []),
    ...(access.organizationEvents ? (["organization"] as const) : []),
    ...(access.departmentEvents ? (["department"] as const) : []),
  ];
  const start = isoToParts(existing && !existing.all_day ? existing.start : null, zone);
  const end = isoToParts(existing && !existing.all_day ? existing.end : null, zone);
  const [title, setTitle] = useState(existing?.title ?? "");
  const [kind, setKind] = useState<CalendarKind>(existing?.calendar.kind ?? kinds[0] ?? "personal");
  const [department, setDepartment] = useState(existing?.calendar.department_id ?? "");
  const [departmentOpen, setDepartmentOpen] = useState(false);
  const [allDay, setAllDay] = useState(existing?.all_day ?? false);
  const [startDay, setStartDay] = useState(start.day || day);
  const [startTime, setStartTime] = useState(start.time || "09:00");
  const [endDay, setEndDay] = useState(end.day || day);
  const [endTime, setEndTime] = useState(end.time || "10:00");
  const [firstDay, setFirstDay] = useState(existing?.start_date ?? day);
  const [lastDay, setLastDay] = useState(existing?.end_date ?? existing?.start_date ?? day);
  const [repeat, setRepeat] = useState<string>(existing?.recurrence ?? "none");
  const [repeatOpen, setRepeatOpen] = useState(false);
  const [until, setUntil] = useState(existing?.recurrence_until ?? "");
  const [location, setLocation] = useState(existing?.location ?? "");
  const [description, setDescription] = useState(existing?.description ?? "");
  const [reminder, setReminder] = useState(
    existing?.reminder_minutes === null || existing?.reminder_minutes === undefined
      ? "none"
      : String(existing.reminder_minutes),
  );
  const [reminderOpen, setReminderOpen] = useState(false);
  const [people, setPeople] = useState<PersonRef[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  async function save() {
    setError("");
    setErrors({});
    let times: Record<string, string>;
    if (allDay) {
      if (lastDay < firstDay) {
        setError(t("cmEndBeforeStart"));
        return;
      }
      times = { start_date: firstDay, end_date: lastDay };
    } else {
      const a = parseTime(startTime);
      const b = parseTime(endTime);
      if (!a || !b || !startDay || !endDay) {
        setError(t("cmTimeInvalid"));
        return;
      }
      const from = localToIso(startDay, a, zone);
      const to = localToIso(endDay, b, zone);
      if (new Date(to) <= new Date(from)) {
        setError(t("cmEndBeforeStart"));
        return;
      }
      times = { start: from, end: to };
    }
    const body = {
      title,
      description,
      location,
      calendar: kind,
      department_id: kind === "department" ? department : undefined,
      all_day: allDay,
      ...times,
      recurrence: { kind: repeat as "none", until: repeat === "none" || !until ? null : until },
      reminder_minutes: reminder === "none" ? null : Number(reminder),
      ...(existing ? {} : { invitee_ids: people.map((p) => p.id) }),
    };
    setBusy(true);
    const saved = await ccall<CalendarEvent>(
      existing
        ? calendarEventsUpdate({ path: { event_id: existing.id }, body: body as never })
        : calendarEventsCreate({ body: body as never }),
    );
    setBusy(false);
    if (!saved.ok) {
      setErrors(fieldErrors(saved));
      setError(errorText(saved));
      return;
    }
    refresh();
    router.replace({ pathname: "/calendar/event/[id]", params: { id: saved.data.id } });
  }

  const repeatChoices = (["none", "daily", "weekly", "monthly"] as const).map((r) => ({
    key: r,
    label: t(`cmRepeat.${r}` as MessageKey),
  }));
  return (
    <Screen testID="event-editor">
      {error ? <ErrorText testID="event-editor-error">{error}</ErrorText> : null}
      <SectionCard>
        <TextField
          label={t("cmEventTitle")}
          value={title}
          maxLength={200}
          onChangeText={setTitle}
          error={errors.title}
          testID="event-title"
        />
        {kinds.length > 1 && !existing ? (
          <SegmentedControl
            value={kind}
            onChange={(v) => setKind(v as CalendarKind)}
            segments={kinds.map((k) => ({
              key: k,
              label: t(`cmCal.${k}` as MessageKey),
              testID: `event-kind-${k}`,
            }))}
          />
        ) : null}
        {kind === "department" ? (
          <>
            <PickerField
              label={t("cmCal.department")}
              value={departmentOptions(departments.data).find((o) => o.key === department)?.label}
              onPress={() => setDepartmentOpen(true)}
              error={errors.department_id}
              testID="event-department"
            />
            <Picker
              visible={departmentOpen}
              title={t("cmCal.department")}
              options={departmentOptions(departments.data)}
              selected={department || null}
              onClose={() => setDepartmentOpen(false)}
              onSelect={(k) => {
                setDepartmentOpen(false);
                if (k) setDepartment(k);
              }}
              testID="event-department-picker"
            />
          </>
        ) : null}
      </SectionCard>
      <SectionCard>
        <Txt variant="secondary" tone="secondary">
          {t("cmTimesIn", { zone })}
        </Txt>
        <SwitchRow
          label={t("cmAllDayEvent")}
          value={allDay}
          onChange={setAllDay}
          testID="event-all-day"
        />
        {allDay ? (
          <>
            <DateField
              label={t("cmFirstDay")}
              value={firstDay}
              onChange={setFirstDay}
              testID="event-first-day"
            />
            <DateField
              label={t("cmLastDay")}
              value={lastDay}
              onChange={setLastDay}
              testID="event-last-day"
            />
          </>
        ) : (
          <>
            <DateTimeField
              label={t("cmStartsOn")}
              timeLabel={t("cmStartTime")}
              day={startDay}
              time={startTime}
              onDay={(v) => {
                setStartDay(v);
                if (endDay < v) setEndDay(v);
              }}
              onTime={setStartTime}
              error={errors.start}
              testID="event-start"
            />
            <DateTimeField
              label={t("cmEndsOn")}
              timeLabel={t("cmEndTime")}
              day={endDay}
              time={endTime}
              onDay={setEndDay}
              onTime={setEndTime}
              error={errors.end}
              testID="event-end"
            />
          </>
        )}
      </SectionCard>
      <SectionCard>
        <PickerField
          label={t("cmRepeats")}
          value={t(`cmRepeat.${repeat}` as MessageKey)}
          onPress={() => setRepeatOpen(true)}
          testID="event-repeat"
        />
        <Picker
          visible={repeatOpen}
          title={t("cmRepeats")}
          options={repeatChoices}
          selected={repeat}
          onClose={() => setRepeatOpen(false)}
          onSelect={(k) => {
            setRepeatOpen(false);
            if (k) setRepeat(k);
          }}
          testID="event-repeat-picker"
        />
        {repeat !== "none" ? (
          <>
            <DateField
              label={t("cmRepeatUntil")}
              value={until}
              onChange={setUntil}
              helper={t("cmRepeatUntilHint")}
              error={errors["recurrence.until"] ?? errors.recurrence}
              testID="event-until"
            />
            {until ? (
              <Button
                label={t("cmClear")}
                kind="text"
                fullWidth={false}
                onPress={() => setUntil("")}
                testID="event-until-clear"
              />
            ) : null}
          </>
        ) : null}
        <TextField
          label={t("cmLocation")}
          value={location}
          maxLength={200}
          onChangeText={setLocation}
          testID="event-location"
        />
        <TextField
          label={t("cmDescription")}
          value={description}
          multiline
          numberOfLines={4}
          textAlignVertical="top"
          maxLength={4000}
          onChangeText={setDescription}
          testID="event-description"
        />
        <PickerField
          label={t("cmReminder")}
          value={reminder === "none" ? t("cmNoReminder") : reminderLabel(Number(reminder))}
          onPress={() => setReminderOpen(true)}
          error={errors.reminder_minutes}
          testID="event-reminder"
        />
        <Picker
          visible={reminderOpen}
          title={t("cmReminder")}
          options={reminderOptions()}
          selected={reminder}
          onClose={() => setReminderOpen(false)}
          onSelect={(k) => {
            setReminderOpen(false);
            if (k) setReminder(k);
          }}
          testID="event-reminder-picker"
        />
      </SectionCard>
      {!existing ? (
        <SectionCard title={t("cmInvited", { count: people.length })}>
          <PersonSearch
            label={t("cmInvitePerson")}
            source="calendar"
            exclude={new Set(people.map((p) => p.id))}
            onPick={(p) => setPeople((c) => [...c, p])}
            testID="event-invite-add"
          />
          <ChosenList
            items={people.map((p) => ({ id: p.id, name: p.name, detail: p.job_title }))}
            onRemove={(pid) => setPeople((c) => c.filter((p) => p.id !== pid))}
            testID="event-invitee"
          />
        </SectionCard>
      ) : null}
      <Button
        label={t("save")}
        busy={busy}
        missing={
          !title.trim()
            ? t("missingTitle")
            : kind === "department" && !department
              ? t("missingDepartment")
              : null
        }
        onPress={() => void save()}
        testID="event-save"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  pad: { padding: space.lg, gap: space.md },
  nav: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  navTitle: { flex: 1, textAlign: "center" },
  weekRow: { flexDirection: "row" },
  cell: { flex: 1, textAlign: "center", alignItems: "center", minHeight: 24 },
  day: {
    minHeight: 48,
    paddingVertical: space.xs,
    borderWidth: 1,
    borderColor: "transparent",
    borderRadius: 8,
    justifyContent: "center",
  },
  dots: { flexDirection: "row", gap: 3, height: 6, marginTop: 2 },
  dot: { width: 5, height: 5, borderRadius: 3 },
  answers: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.sm,
    padding: space.lg,
    paddingTop: space.sm,
  },
  rowAction: { alignItems: "flex-end", paddingHorizontal: space.lg, paddingBottom: space.sm },
});
