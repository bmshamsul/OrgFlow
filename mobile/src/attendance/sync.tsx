/** Sending check-ins and check-outs, and keeping the offline queue moving.
 *
 * ``sendEvent`` makes the one call and says what to do next: it was taken, try again later (no
 * connection, a server error, a throttle) or it was refused (the server's own sentence is kept).
 * ``AttendanceSync`` (mounted once in the signed-in layout) flushes the queue when the app opens,
 * when it comes back to the foreground and every minute while something waits. The attendance card
 * also flushes after it has loaded the day successfully. */
import { attendanceMyCheckIn, attendanceMyCheckOut } from "@orgflow/api-client";
import { useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";

import { call, errorText } from "../admin/api";
import { attendanceAccess } from "../features";
import { useSession } from "../SessionContext";
import {
  attendanceQueue,
  type AttendanceQueue,
  type FlushOutcome,
  type QueuedEvent,
  type QueueState,
  type SendResult,
} from "./queue";

export const SYNC_MS = 60_000;

/** One call for an event. ``stamp`` sends the saved time (a queued event); a live press leaves the
 * time to the server, so a wrong phone clock never matters. */
export async function sendEvent(event: QueuedEvent, stamp: boolean): Promise<SendResult> {
  const body = {
    client_id: event.clientId,
    ...(stamp ? { recorded_at: event.recordedAt } : {}),
    ...(event.latitude !== undefined && event.longitude !== undefined
      ? {
          latitude: event.latitude,
          longitude: event.longitude,
          ...(event.accuracyM !== undefined ? { accuracy_m: event.accuracyM } : {}),
        }
      : {}),
  };
  const result = await call(
    event.kind === "check_in" ? attendanceMyCheckIn({ body }) : attendanceMyCheckOut({ body }),
  );
  if (result.ok) return { result: "sent" };
  // No answer, a server problem or a throttle: the event is kept. A 401 is the session manager's
  // business (it refreshes or signs out); the event waits for the next session.
  if (result.code === "NETWORK" || result.status === 0 || result.status >= 500) {
    return { result: "retry" };
  }
  if (result.status === 429 || result.status === 401) return { result: "retry" };
  return { result: "refused", message: errorText(result) };
}

// --- who just synced -----------------------------------------------------------------------------

let syncedCount = 0;
const syncListeners = new Set<() => void>();

/** A number that changes whenever a flush has sent something (screens reload on it). */
export function useSynced(): number {
  return useSyncExternalStore(
    (listener) => {
      syncListeners.add(listener);
      return () => {
        syncListeners.delete(listener);
      };
    },
    () => syncedCount,
  );
}

/** Sends the person's waiting events now. Resolves to what happened. */
export async function flushQueue(
  userId: string,
  queue: AttendanceQueue = attendanceQueue,
): Promise<FlushOutcome> {
  const outcome = await queue.flush(userId, (event) => sendEvent(event, true));
  if (outcome.sent > 0 || outcome.refused > 0) {
    syncedCount += 1;
    for (const listener of syncListeners) listener();
  }
  return outcome;
}

export function useQueueState(queue: AttendanceQueue = attendanceQueue): QueueState {
  return useSyncExternalStore(queue.subscribe, queue.snapshot);
}

/** Renders nothing. Keeps the queue of the signed-in person moving while the app runs. */
export function AttendanceSync() {
  const { me } = useSession();
  const enabled = attendanceAccess(me).checkin;
  const userId = me?.user.id ?? "";
  const state = useQueueState();
  const waiting = state.events.some((e) => e.userId === userId);

  useEffect(() => {
    if (!enabled || !userId) return undefined;
    void attendanceQueue.load().then(() => flushQueue(userId));
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") void flushQueue(userId);
    });
    return () => subscription.remove();
  }, [enabled, userId]);

  useEffect(() => {
    if (!enabled || !userId || !waiting) return undefined;
    const timer = setInterval(() => void flushQueue(userId), SYNC_MS);
    return () => clearInterval(timer);
  }, [enabled, userId, waiting]);

  return null;
}
