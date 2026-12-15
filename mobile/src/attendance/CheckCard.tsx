/** The Check in / Check out card at the top of Home: the state of today, a running clock while the
 * person is at work, and the one button. When the server cannot be reached the press is saved on the
 * phone and sent later (see queue.ts). */
import { attendanceMyToday } from "@orgflow/api-client";
import { Clock, LogIn, LogOut } from "lucide-react-native";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { call, useLoad } from "../admin/api";
import { attendanceAccess } from "../features";
import { useSession } from "../SessionContext";
import { t } from "../strings";
import { space, useTheme } from "../theme";
import { Button, Chip, ErrorText, Notice, SectionCard, Skeleton, StatusPill, Txt } from "../ui";
import { ConfirmDialog } from "../ui/forms";
import { clock, durationText, elapsed, statusLabel, statusTone, type Today } from "./model";
import {
  currentLocation,
  explanationDeclined,
  rememberDeclined,
  type LocationNote,
} from "./location";
import { attendanceQueue, newClientId, type QueuedEvent } from "./queue";
import { flushQueue, sendEvent, useQueueState, useSynced } from "./sync";

/** The clock of a running check-in: re-renders every second while ``active``. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return undefined;
    const first = setTimeout(() => setNow(Date.now()), 0);
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [active]);
  return now;
}

/** Today as the card shows it: the server's day with the waiting events applied in order. */
export function effectiveToday(
  today: Today | null,
  pending: QueuedEvent[],
): { openSince: string | null; lastOut: string | null } {
  let openSince = today?.open_record?.check_in_at ?? null;
  let lastOut: string | null = today?.day?.check_out_at ?? null;
  for (const event of pending) {
    if (event.kind === "check_in") {
      openSince = event.recordedAt;
      lastOut = null;
    } else {
      openSince = null;
      lastOut = event.recordedAt;
    }
  }
  return { openSince, lastOut };
}

export function CheckCard() {
  const { me } = useSession();
  const theme = useTheme();
  const access = attendanceAccess(me);
  const userId = me?.user.id ?? "";
  const loaded = useLoad(() => call(attendanceMyToday()), "today", access.checkin);
  const queue = useQueueState();
  const synced = useSynced();
  const pending = queue.events.filter((e) => e.userId === userId);
  const rejected = queue.rejected.filter((e) => e.userId === userId);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [locationNote, setLocationNote] = useState<LocationNote | null>(null);
  // The explanation shown once before the system's location question; resolves with the answer.
  const [asking, setAsking] = useState(false);
  const answer = useRef<((agreed: boolean) => void) | null>(null);
  const today = (loaded.data as unknown as Today | null) ?? null;
  const { openSince, lastOut } = effectiveToday(today, pending);
  const now = useNow(openSince !== null);

  // The queue is read from disk once; a day loaded after a flush shows what was sent.
  useEffect(() => {
    void attendanceQueue.load();
  }, []);
  const reload = loaded.reload;
  useEffect(() => {
    if (synced > 0) reload();
  }, [synced, reload]);

  // Back on Home from another screen (a correction, the month): the day may have changed.
  const seen = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (seen.current) reload();
      seen.current = true;
    }, [reload]),
  );

  // A successful load is the cue to send what waits (the connection works).
  const flushedFor = useRef<unknown>(null);
  useEffect(() => {
    if (!today || flushedFor.current === today || !userId) return;
    flushedFor.current = today;
    if (attendanceQueue.pendingFor(userId).length > 0) void flushQueue(userId);
  }, [today, userId]);

  if (!access.checkin) return null;

  async function press(kind: "check_in" | "check_out") {
    setBusy(true);
    setError("");
    setMessage("");
    setLocationNote(null);
    // The time of the press, taken before waiting for the position or the person's answers.
    const recordedAt = new Date().toISOString();
    const located = await currentLocation(
      () =>
        new Promise<boolean>((resolve) => {
          answer.current = resolve;
          setAsking(true);
        }),
      await explanationDeclined(userId),
      () => void rememberDeclined(userId),
    );
    const position = located.position;
    setLocationNote(located.note);
    const event: QueuedEvent = {
      clientId: newClientId(),
      kind,
      recordedAt,
      userId,
      ...(position
        ? {
            latitude: position.latitude,
            longitude: position.longitude,
            accuracyM: position.accuracyM,
          }
        : {}),
    };
    // Something already waits: this press goes behind it, so the server sees them in order.
    if (attendanceQueue.pendingFor(userId).length > 0) {
      await attendanceQueue.enqueue(event);
      setBusy(false);
      setMessage(t("attSavedOffline"));
      void flushQueue(userId);
      return;
    }
    const result = await sendEvent(event, false);
    if (result.result === "retry") {
      await attendanceQueue.enqueue(event);
      setMessage(t("attSavedOffline"));
    } else if (result.result === "refused") {
      setError(result.message);
      reload();
    } else {
      setMessage(kind === "check_in" ? t("attCheckedInDone") : t("attCheckedOutDone"));
      reload();
    }
    setBusy(false);
  }

  async function sendNow() {
    setSending(true);
    const outcome = await flushQueue(userId);
    setSending(false);
    if (outcome.sent > 0 && outcome.waiting === 0) setMessage(t("attSent"));
  }

  const day = today?.day ?? null;
  const open = openSince !== null;
  const spent = open && openSince ? elapsed(openSince, now) : null;
  const zone = today?.time_zone ?? "";
  const status = day?.status ?? "";
  const nothingToDo =
    !open && (status === "on_leave" || status === "holiday" || status === "weekly_off");
  const canIn = pending.length > 0 ? !open : (today?.can_check_in ?? false);
  const canOut = pending.length > 0 ? open : (today?.can_check_out ?? false);

  return (
    <SectionCard
      title={t("attCardTitle")}
      action={{
        label: t("attOpenMine"),
        onPress: () => router.push("/attendance"),
        testID: "att-open",
      }}
      testID="att-card"
    >
      <View style={styles.body}>
        {!today && loaded.loading && pending.length === 0 ? (
          <Skeleton height={96} />
        ) : !today && loaded.failed && pending.length === 0 ? (
          <View style={styles.body}>
            <ErrorText testID="att-load-failed">{t("attLoadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={reload} testID="att-retry" />
          </View>
        ) : (
          <>
            {spent ? (
              <View
                accessible
                accessibilityLabel={t("attElapsedSpoken", {
                  hours: spent.hours,
                  minutes: spent.minutes,
                })}
                style={styles.clock}
              >
                <Clock size={28} strokeWidth={1.75} color={theme.primary} />
                <View>
                  <Txt variant="pageTitle" testID="att-elapsed">
                    {spent.text}
                  </Txt>
                  <Txt variant="secondary" tone="secondary" testID="att-since">
                    {t("attCheckedInSince", { time: clock(openSince, zone) })}
                  </Txt>
                </View>
              </View>
            ) : lastOut ? (
              <View style={styles.status}>
                <Txt variant="body" testID="att-done">
                  {t("attCheckedOutAt", { time: clock(lastOut, zone) })}
                </Txt>
                {day && day.worked_minutes > 0 && pending.length === 0 ? (
                  <Txt variant="secondary" tone="secondary" testID="att-worked">
                    {t("attWorkedToday", { duration: durationText(day.worked_minutes) })}
                  </Txt>
                ) : null}
              </View>
            ) : (
              <Txt variant="body" tone="secondary" testID="att-idle">
                {status === "on_leave"
                  ? t("attOnLeaveToday")
                  : status === "holiday"
                    ? t("attHolidayToday")
                    : status === "weekly_off"
                      ? t("attWeeklyOffToday")
                      : t("attNotCheckedIn")}
              </Txt>
            )}

            {day && (day.late || day.flagged) && status ? (
              <View style={styles.chips}>
                <StatusPill label={statusLabel(status)} tone={statusTone(status)} />
                {day.flagged ? <Chip label={t("attFlagged")} /> : null}
              </View>
            ) : null}

            {canIn && !open ? (
              <Button
                label={t("attCheckIn")}
                icon={LogIn}
                busy={busy}
                onPress={() => void press("check_in")}
                testID="att-check-in"
              />
            ) : null}
            {canOut && open ? (
              <Button
                label={t("attCheckOut")}
                icon={LogOut}
                busy={busy}
                onPress={() => void press("check_out")}
                testID="att-check-out"
              />
            ) : null}
            {!canIn && !canOut && !nothingToDo && today && pending.length === 0 && !lastOut ? (
              <Txt variant="secondary" tone="muted" testID="att-no-action">
                {today.web_checkin_enabled ? t("attNotCheckedIn") : t("attWebOff")}
              </Txt>
            ) : null}
          </>
        )}

        {pending.length > 0 ? (
          <View style={styles.saved} testID="att-pending">
            <Notice testID="att-saved">
              {pending.length === 1
                ? t("attSavedOfflineOne")
                : t("attSavedOfflineDetail", { count: pending.length })}
            </Notice>
            <Button
              label={t("attSendNow")}
              kind="outlined"
              busy={sending}
              onPress={() => void sendNow()}
              testID="att-send-now"
            />
          </View>
        ) : message ? (
          <Notice testID="att-message">{message}</Notice>
        ) : null}

        {locationNote ? (
          <Txt variant="secondary" tone="muted" testID="att-location-note">
            {locationNote === "denied" ? t("attLocationDenied") : t("attLocationUnavailable")}
          </Txt>
        ) : null}

        {rejected.map((r) => (
          <View key={r.clientId} style={styles.saved} testID={`att-rejected-${r.clientId}`}>
            <Notice tone="danger">
              {`${t("attRejectedTitle", {
                kind: r.kind === "check_in" ? t("attRejectedCheckIn") : t("attRejectedCheckOut"),
              })}. ${t("attRejectedBody", { time: clock(r.recordedAt, zone), message: r.message })}`}
            </Notice>
            <Button
              label={t("attRejectedDismiss")}
              kind="text"
              onPress={() => void attendanceQueue.dismiss(r.clientId)}
              testID="att-rejected-dismiss"
            />
          </View>
        ))}

        <ErrorText testID="att-error">{error}</ErrorText>
      </View>
      <ConfirmDialog
        visible={asking}
        title={t("attLocationAskTitle")}
        body={t("attLocationAskBody")}
        confirmLabel={t("attLocationAskContinue")}
        onConfirm={() => {
          setAsking(false);
          answer.current?.(true);
          answer.current = null;
        }}
        onCancel={() => {
          setAsking(false);
          answer.current?.(false);
          answer.current = null;
        }}
        testID="att-location-ask"
      />
    </SectionCard>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.md },
  clock: { flexDirection: "row", alignItems: "center", gap: space.md },
  status: { gap: space.xs },
  chips: { flexDirection: "row", gap: space.sm, flexWrap: "wrap" },
  saved: { gap: space.sm },
});
