/** Training on the phone: an employee's own sessions, history and certificates, the course
 * catalogue with training requests, and a manager's read-only team view. HR's administration
 * (courses, sessions, enrolment, attendance, completion) is on the web. The server decides what
 * each call may do; the screens show an action only when the record allows it. */
import { router, useLocalSearchParams } from "expo-router";
import { Award, BookOpen, CalendarDays, FileQuestion } from "lucide-react-native";
import { useState } from "react";
import { Linking, StyleSheet, View } from "react-native";

import { errorText, fieldErrors, useLoad, type Outcome } from "../admin/api";
import { useFeed } from "../admin/paging";
import { momentText } from "../comm/model";
import { useSession } from "../SessionContext";
import { dayText } from "../payroll/model";
import { useParamSearch, useParamState } from "../paramState";
import { t } from "../strings";
import { space } from "../theme";
import {
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorText,
  ListGroup,
  ListRow,
  Notice,
  Picker,
  PickerField,
  Screen,
  SearchField,
  SectionCard,
  SegmentedControl,
  SkeletonRows,
  StatusPill,
  TextField,
  Txt,
} from "../ui";
import { DiscardGuard } from "../ui/DiscardGuard";
import { trainingAccess } from "./access";
import {
  PAGE_SIZE,
  cancelEnrolment,
  loadCertificates,
  loadCourseSessions,
  loadCourses,
  loadEnrolments,
  loadRequests,
  loadSession,
  sendRequest,
  withdrawRequest,
} from "./api";
import {
  certificateLabel,
  certificateTone,
  enrolmentLabel,
  enrolmentTone,
  isOnline,
  requestLabel,
  requestTone,
  type Certificate,
  type Course,
  type Enrolment,
  type TrainingRequest,
} from "./model";

const zoneOf = (me: ReturnType<typeof useSession>["me"]) => me?.organization?.timezone ?? "UTC";

type Feed<T> = ReturnType<typeof useFeed<T, number>>;

/** Page-numbered paging for ``useFeed``. */
const pager =
  <T,>(load: (page: number) => Promise<Outcome<{ count: number; results: T[] }>>) =>
  async (cursor: number | null) => {
    const number = cursor ?? 1;
    const result = await load(number);
    if (!result.ok) return result;
    const next = number * PAGE_SIZE < result.data.count ? number + 1 : null;
    return {
      ok: true as const,
      data: { rows: result.data.results, next, count: result.data.count },
    };
  };

/** Loading, failure, empty and "Load more" around the rows of a feed. */
function FeedBody<T>({
  feed,
  empty,
  rows,
}: {
  feed: Feed<T>;
  empty: string;
  rows: (items: T[]) => React.ReactNode;
}) {
  if (feed.loading) return <SkeletonRows count={3} />;
  if (feed.failed)
    return (
      <View style={styles.pad}>
        <ErrorText>{t("loadFailed")}</ErrorText>
        <Button label={t("retry")} kind="outlined" onPress={feed.reload} />
      </View>
    );
  if (feed.rows.length === 0) return <EmptyState icon={BookOpen} title={empty} />;
  return (
    <>
      <ListGroup>{rows(feed.rows)}</ListGroup>
      {feed.hasMore ? (
        <View style={styles.pad}>
          <Button
            label={t("loadMore")}
            kind="outlined"
            busy={feed.loadingMore}
            onPress={feed.more}
          />
        </View>
      ) : null}
    </>
  );
}

// --- enrolments -------------------------------------------------------------------------------

function whereOf(session: { venue: string }, online: boolean): string {
  return session.venue || (online ? t("trnOnline") : "");
}

function EnrolmentRows({
  rows,
  zone,
  team,
  online,
}: {
  rows: Enrolment[];
  zone: string;
  /** Team rows name the person. */
  team: boolean;
  online: (e: Enrolment) => boolean;
}) {
  return rows.map((e) => (
    <ListRow
      key={e.id}
      icon={CalendarDays}
      title={team && e.employee ? e.employee.name : e.session.course.title}
      subtitle={[
        team ? e.session.course.title : null,
        momentText(e.session.starts_at, zone),
        whereOf(e.session, online(e)),
      ]
        .filter(Boolean)
        .join(" · ")}
      trailing={<StatusPill label={enrolmentLabel(e)} tone={enrolmentTone(e)} />}
      onPress={team ? undefined : () => router.push(`/training/session/${e.session.id}`)}
      testID={`enrolment-${e.id}`}
    />
  ));
}

const modeOnline = (e: Enrolment) => isOnline(e.session.course.delivery_mode);

function CertificateRows({ rows }: { rows: Certificate[] }) {
  return rows.map((c) => (
    <ListRow
      key={c.id}
      icon={Award}
      title={c.course.title}
      subtitle={[
        t("trnCertIssued", { date: dayText(c.issued_on) }),
        c.expires_on ? t("trnCertExpires", { date: dayText(c.expires_on) }) : t("trnCertNoExpiry"),
      ].join(" · ")}
      trailing={<StatusPill label={certificateLabel(c)} tone={certificateTone(c)} />}
      testID={`certificate-${c.id}`}
    />
  ));
}

export function MyTrainingScreen() {
  const { me } = useSession();
  const access = trainingAccess(me);
  const zone = zoneOf(me);
  const [tab, setTab] = useParamState("tab", "upcoming");
  const view =
    tab === "history" || (tab === "certificates" && access.certificates) ? tab : "upcoming";
  const upcoming = useFeed<Enrolment, number>(
    pager((page) => loadEnrolments(page, "mine", "upcoming")),
    "training-upcoming",
    view === "upcoming",
  );
  const history = useFeed<Enrolment, number>(
    pager((page) => loadEnrolments(page, "mine", "history")),
    "training-history",
    view === "history",
  );
  const certificates = useFeed<Certificate, number>(
    pager(loadCertificates),
    "training-certificates",
    view === "certificates",
  );
  const active = view === "upcoming" ? upcoming : view === "history" ? history : certificates;
  return (
    <Screen
      title={t("trnMine")}
      testID="training-mine"
      refreshing={false}
      onRefresh={active.reload}
    >
      <SegmentedControl
        segments={[
          { key: "upcoming", label: t("trnUpcoming"), testID: "mine-upcoming" },
          { key: "history", label: t("trnHistory"), testID: "mine-history" },
          ...(access.certificates
            ? [{ key: "certificates", label: t("trnCertificates"), testID: "mine-certificates" }]
            : []),
        ]}
        value={view}
        onChange={setTab}
      />
      <SectionCard padded={false}>
        {view === "certificates" ? (
          <FeedBody
            feed={certificates}
            empty={t("trnNoCertificates")}
            rows={(rows) => <CertificateRows rows={rows} />}
          />
        ) : (
          <FeedBody
            feed={view === "upcoming" ? upcoming : history}
            empty={view === "upcoming" ? t("trnNoUpcoming") : t("trnNoHistory")}
            rows={(rows) => (
              <EnrolmentRows rows={rows} zone={zone} team={false} online={modeOnline} />
            )}
          />
        )}
      </SectionCard>
    </Screen>
  );
}

// --- one session (the link of its notifications and of its calendar event) --------------------

export function SessionScreen() {
  const { id = "" } = useLocalSearchParams<{ id: string }>();
  const { me } = useSession();
  const zone = zoneOf(me);
  const load = useLoad(() => loadSession(id), `training-session-${id}`);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const session = load.data;
  // Read once per visit; a reload does not need a fresher clock to hide a button.
  const [now] = useState(() => Date.now());

  const cancel = async (enrolmentId: string) => {
    setBusy(true);
    const result = await cancelEnrolment(enrolmentId);
    setBusy(false);
    setAsking(false);
    if (result.ok) {
      setFailure(null);
      setDone(t("trnCancelled"));
      load.reload();
    } else setFailure(errorText(result));
  };

  const mine = session?.my_enrolment ?? null;
  const canCancel =
    Boolean(session) &&
    mine !== null &&
    (mine.status === "enrolled" || mine.status === "waitlisted") &&
    session?.status === "scheduled" &&
    new Date(session.starts_at).getTime() > now;

  return (
    <Screen
      title={t("trnSession")}
      testID="training-session"
      refreshing={false}
      onRefresh={() => {
        setDone(null);
        load.reload();
      }}
    >
      {load.loading && !session ? (
        <SkeletonRows count={4} />
      ) : !session ? (
        <ErrorText>{t("trnSessionLoadFailed")}</ErrorText>
      ) : (
        <>
          {done ? <Notice testID="training-done">{done}</Notice> : null}
          <View style={styles.head}>
            <Txt variant="sectionTitle" accessibilityRole="header">
              {session.course.title}
            </Txt>
            <View style={styles.row}>
              {session.status === "cancelled" ? (
                <StatusPill label={t("trnSessionCancelled")} tone="neutral" />
              ) : mine ? (
                <StatusPill
                  label={
                    mine.status === "waitlisted" ? t("trnStatusWaitlisted") : t("trnStatusEnrolled")
                  }
                  tone={mine.status === "waitlisted" ? "warning" : "info"}
                />
              ) : null}
              <Txt variant="caption" tone="secondary">
                {t("trnHours", { hours: session.hours })}
              </Txt>
            </View>
          </View>
          <SectionCard>
            <Detail label={t("trnWhen")} value={momentText(session.starts_at, zone)} />
            {whereOf(session, isOnline(session.course.delivery_mode)) ? (
              <Detail
                label={t("trnWhere")}
                value={whereOf(session, isOnline(session.course.delivery_mode))}
              />
            ) : null}
            {session.trainer_name ? (
              <Detail label={t("trnTrainer")} value={session.trainer_name} />
            ) : null}
            {session.status_note ? <Txt variant="secondary">{session.status_note}</Txt> : null}
            {session.link ? (
              <Button
                label={t("trnLink")}
                kind="outlined"
                onPress={() => void Linking.openURL(session.link)}
                testID="training-link"
              />
            ) : null}
          </SectionCard>
          {failure ? <ErrorText testID="training-error">{failure}</ErrorText> : null}
          {canCancel && mine ? (
            <>
              <Button
                label={t("trnCancelEnrolment")}
                kind="outlined"
                onPress={() => setAsking(true)}
                testID="training-cancel"
              />
              <ConfirmDialog
                visible={asking}
                title={t("trnCancelTitle")}
                body={t("trnCancelBody")}
                confirmLabel={t("trnCancelConfirm")}
                cancelLabel={t("trnKeep")}
                danger
                busy={busy}
                onConfirm={() => void cancel(mine.id)}
                onCancel={() => setAsking(false)}
                testID="training-cancel-confirm"
              />
            </>
          ) : null}
        </>
      )}
    </Screen>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.detail} accessible accessibilityLabel={`${label}: ${value}`}>
      <Txt variant="caption" tone="secondary">
        {label}
      </Txt>
      <Txt variant="body">{value}</Txt>
    </View>
  );
}

// --- the catalogue and my requests ------------------------------------------------------------

function CourseRows({ rows }: { rows: Course[] }) {
  const { me } = useSession();
  const asking = trainingAccess(me).requests;
  return rows.map((c) => (
    <ListRow
      key={c.id}
      icon={BookOpen}
      title={c.title}
      subtitle={[
        c.provider,
        isOnline(c.delivery_mode) ? t("trnOnline") : null,
        t("trnHours", { hours: c.duration_hours }),
      ]
        .filter(Boolean)
        .join(" · ")}
      onPress={
        asking
          ? () =>
              router.push({
                pathname: "/training/request",
                params: { course: c.id, title: c.title },
              })
          : undefined
      }
      testID={`course-${c.id}`}
    />
  ));
}

function RequestRows({
  rows,
  zone,
  team,
  onWithdraw,
}: {
  rows: TrainingRequest[];
  zone: string;
  team: boolean;
  onWithdraw?: (row: TrainingRequest) => void;
}) {
  return rows.map((r) => (
    <ListRow
      key={r.id}
      icon={FileQuestion}
      title={team && r.employee ? r.employee.name : r.course.title}
      subtitle={[
        team ? r.course.title : null,
        r.session ? momentText(r.session.starts_at, zone) : null,
        r.reason,
        !team && r.status === "submitted" && onWithdraw ? t("trnWithdrawHint") : null,
      ]
        .filter(Boolean)
        .join(" · ")}
      trailing={<StatusPill label={requestLabel(r.status)} tone={requestTone(r.status)} />}
      onPress={!team && r.status === "submitted" && onWithdraw ? () => onWithdraw(r) : undefined}
      testID={`request-${r.id}`}
    />
  ));
}

export function CatalogueScreen() {
  const { me } = useSession();
  const access = trainingAccess(me);
  const zone = zoneOf(me);
  const [tab, setTab] = useParamState("tab", access.courses ? "courses" : "requests");
  const view = tab === "requests" && access.requests ? "requests" : "courses";
  const [text, setText] = useParamSearch("q");
  const [query] = useParamState("q", "");
  const courses = useFeed<Course, number>(
    pager((page) => loadCourses(page, query)),
    `training-courses-${query}`,
    view === "courses" && access.courses,
  );
  const requests = useFeed<TrainingRequest, number>(
    pager((page) => loadRequests(page, "mine")),
    "training-requests",
    view === "requests",
  );
  const [withdrawing, setWithdrawing] = useState<TrainingRequest | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const withdraw = async () => {
    if (!withdrawing) return;
    setBusy(true);
    const result = await withdrawRequest(withdrawing.id);
    setBusy(false);
    setWithdrawing(null);
    if (result.ok) {
      setFailure(null);
      setDone(t("trnWithdrawn"));
      requests.reload();
    } else setFailure(errorText(result));
  };

  return (
    <Screen
      title={t("trnCatalogue")}
      testID="training-catalogue"
      refreshing={false}
      onRefresh={view === "courses" ? courses.reload : requests.reload}
    >
      {access.courses && access.requests ? (
        <SegmentedControl
          segments={[
            { key: "courses", label: t("trnCourses"), testID: "catalogue-courses" },
            { key: "requests", label: t("trnRequests"), testID: "catalogue-requests" },
          ]}
          value={view}
          onChange={setTab}
        />
      ) : null}
      {done ? <Notice testID="training-done">{done}</Notice> : null}
      {failure ? <ErrorText testID="training-error">{failure}</ErrorText> : null}
      {view === "courses" ? (
        <>
          <SearchField
            value={text}
            onChangeText={setText}
            placeholder={t("trnSearch")}
            testID="course-search"
          />
          <SectionCard padded={false}>
            <FeedBody
              feed={courses}
              empty={t("trnNoCourses")}
              rows={(rows) => <CourseRows rows={rows} />}
            />
          </SectionCard>
        </>
      ) : (
        <SectionCard padded={false}>
          <FeedBody
            feed={requests}
            empty={t("trnNoRequests")}
            rows={(rows) => (
              <RequestRows rows={rows} zone={zone} team={false} onWithdraw={setWithdrawing} />
            )}
          />
        </SectionCard>
      )}
      <ConfirmDialog
        visible={withdrawing !== null}
        title={t("trnWithdrawTitle")}
        body={t("trnWithdrawBody")}
        confirmLabel={t("trnWithdrawConfirm")}
        cancelLabel={t("trnKeepRequest")}
        danger
        busy={busy}
        onConfirm={() => void withdraw()}
        onCancel={() => setWithdrawing(null)}
        testID="training-withdraw-confirm"
      />
    </Screen>
  );
}

// --- ask for a course -------------------------------------------------------------------------

export function RequestScreen() {
  const { course = "", title = "" } = useLocalSearchParams<{ course: string; title: string }>();
  const { me } = useSession();
  const zone = zoneOf(me);
  const sessions = useLoad(() => loadCourseSessions(course), `training-course-sessions-${course}`);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const open = (sessions.data?.results ?? []).filter(
    (s) => s.status === "scheduled" && s.can_request,
  );
  const chosen = open.find((s) => s.id === sessionId) ?? null;
  const errors = fieldErrors(failure);

  const send = async () => {
    setBusy(true);
    const result = await sendRequest({
      course_id: course,
      session_id: chosen?.id ?? null,
      reason: reason.trim(),
    });
    setBusy(false);
    if (result.ok) router.replace({ pathname: "/training/catalogue", params: { tab: "requests" } });
    else setFailure(result);
  };

  return (
    <DiscardGuard>
      <Screen title={t("trnRequestTitle")} testID="training-request">
        <View style={styles.head}>
          <Txt variant="caption" tone="secondary">
            {t("trnRequestCourse")}
          </Txt>
          <Txt variant="sectionTitle" accessibilityRole="header">
            {title}
          </Txt>
        </View>
        {open.length > 0 ? (
          <PickerField
            label={t("trnRequestSession")}
            value={chosen ? momentText(chosen.starts_at, zone) : null}
            placeholder={t("trnRequestAnySession")}
            helper={t("trnRequestSessionHint")}
            error={errors.session_id}
            onPress={() => setPicking(true)}
            testID="request-session"
          />
        ) : null}
        <TextField
          label={t("trnRequestReason")}
          value={reason}
          onChangeText={setReason}
          multiline
          maxLength={1000}
          required
          error={errors.reason}
          testID="request-reason"
        />
        {failure && !failure.ok && !errors.reason && !errors.session_id ? (
          <ErrorText testID="request-error">{errorText(failure)}</ErrorText>
        ) : null}
        <Button
          label={t("trnRequestSend")}
          busy={busy}
          missing={reason.trim() ? null : t("trnRequestReasonRequired")}
          onPress={() => void send()}
          testID="request-send"
        />
        <Picker
          visible={picking}
          title={t("trnRequestChooseSession")}
          options={open.map((s) => ({
            key: s.id,
            label: momentText(s.starts_at, zone),
            detail: [s.venue, s.full ? t("trnStatusWaitlisted") : ""].filter(Boolean).join(" · "),
          }))}
          selected={sessionId}
          onSelect={(key) => {
            setSessionId(key);
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
          clearLabel={t("trnRequestAnySession")}
        />
      </Screen>
    </DiscardGuard>
  );
}

// --- my team (read only) ----------------------------------------------------------------------

export function TeamTrainingScreen() {
  const { me } = useSession();
  const access = trainingAccess(me);
  const zone = zoneOf(me);
  const [tab, setTab] = useParamState("tab", "enrolments");
  const view = tab === "requests" && access.requests ? "requests" : "enrolments";
  const enrolments = useFeed<Enrolment, number>(
    pager((page) => loadEnrolments(page, "team", "upcoming")),
    "training-team-enrolments",
    view === "enrolments",
  );
  const requests = useFeed<TrainingRequest, number>(
    pager((page) => loadRequests(page, "team", "submitted")),
    "training-team-requests",
    view === "requests",
  );
  return (
    <Screen
      title={t("trnTeam")}
      testID="training-team"
      refreshing={false}
      onRefresh={view === "enrolments" ? enrolments.reload : requests.reload}
    >
      {access.requests ? (
        <SegmentedControl
          segments={[
            { key: "enrolments", label: t("trnTeamEnrolments"), testID: "team-enrolments" },
            { key: "requests", label: t("trnTeamRequests"), testID: "team-requests" },
          ]}
          value={view}
          onChange={setTab}
        />
      ) : null}
      <SectionCard padded={false}>
        {view === "enrolments" ? (
          <FeedBody
            feed={enrolments}
            empty={t("trnNoTeamEnrolments")}
            rows={(rows) => <EnrolmentRows rows={rows} zone={zone} team online={modeOnline} />}
          />
        ) : (
          <FeedBody
            feed={requests}
            empty={t("trnNoTeamRequests")}
            rows={(rows) => <RequestRows rows={rows} zone={zone} team />}
          />
        )}
      </SectionCard>
    </Screen>
  );
}

const styles = StyleSheet.create({
  pad: { padding: space.md, gap: space.sm },
  head: { gap: space.xs },
  row: { flexDirection: "row", alignItems: "center", gap: space.sm, flexWrap: "wrap" },
  detail: { gap: 2, paddingVertical: space.xs },
});
