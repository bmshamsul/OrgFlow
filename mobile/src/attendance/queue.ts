/** The offline queue of check-ins and check-outs.
 *
 * When a check-in or check-out cannot reach the server, it is kept on the phone with the time the
 * person pressed the button (``recordedAt``) and a ``clientId``. The server uses the client ID to
 * make a repeat harmless, so an event that did arrive but whose answer was lost is never recorded
 * twice. The queue is sent in the order it was made (the server refuses an overlap), when the app
 * comes back to the foreground, after a successful load of the attendance card, and every minute
 * while something waits.
 *
 * The queue is a small JSON file in the app's private document folder (expo-secure-store is too
 * small for a list). Each event names the person who made it: another person signing in on the same
 * phone never sends it, and it is dropped after 14 days (the server's limit for a queued record). */
import { File, Paths } from "expo-file-system";

export type EventKind = "check_in" | "check_out";

export type QueuedEvent = {
  clientId: string;
  kind: EventKind;
  /** ISO time of the button press on the phone. */
  recordedAt: string;
  userId: string;
  latitude?: number;
  longitude?: number;
  accuracyM?: number;
};

export type RejectedEvent = QueuedEvent & { message: string };

export type QueueState = { events: QueuedEvent[]; rejected: RejectedEvent[] };

export type SendResult =
  | { result: "sent" }
  /** No connection, a server error or a throttle: try again later, keep the event. */
  | { result: "retry" }
  /** The server will not take it (for example already checked in): drop it and tell the person. */
  | { result: "refused"; message: string };

export type FlushOutcome = { sent: number; refused: number; waiting: number };

export interface QueueStorage {
  read(): Promise<string | null>;
  write(text: string): Promise<void>;
}

/** The server refuses a queued record older than 14 days; so does the phone. */
export const MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

const FILE_NAME = "attendance-queue.json";

/** The queue file in the app's private storage. A failed read is the same as "nothing saved". */
export function fileStorage(): QueueStorage {
  const file = () => new File(Paths.document, FILE_NAME);
  return {
    async read() {
      try {
        const target = file();
        return target.exists ? await target.text() : null;
      } catch {
        return null;
      }
    },
    async write(text) {
      const target = file();
      if (!target.exists) target.create({ overwrite: true });
      await target.write(text);
    },
  };
}

const EMPTY: QueueState = { events: [], rejected: [] };

function isEvent(value: unknown): value is QueuedEvent {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.clientId === "string" &&
    (v.kind === "check_in" || v.kind === "check_out") &&
    typeof v.recordedAt === "string" &&
    typeof v.userId === "string"
  );
}

function isRejected(value: unknown): value is RejectedEvent {
  return isEvent(value) && typeof (value as { message?: unknown }).message === "string";
}

/** A new client ID: 8 to 64 letters, digits and dashes, as the server accepts. */
export function newClientId(now: number = Date.now()): string {
  const random = () => Math.random().toString(36).slice(2, 10).padEnd(8, "0");
  return `att-${now.toString(36)}-${random()}${random()}`;
}

export class AttendanceQueue {
  private state: QueueState = EMPTY;
  private loaded: Promise<void> | null = null;
  private listeners = new Set<() => void>();
  private flushing: Promise<FlushOutcome> | null = null;
  private writes: Promise<void> = Promise.resolve();

  constructor(
    private readonly storage: QueueStorage,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** The current state. A new object on every change (for ``useSyncExternalStore``). */
  snapshot = (): QueueState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private set(next: QueueState): void {
    this.state = next;
    for (const listener of this.listeners) listener();
  }

  /** Forgets everything held in memory and reads the saved queue again next time. For tests. */
  reset(): void {
    this.state = EMPTY;
    this.loaded = null;
    this.flushing = null;
    this.writes = Promise.resolve();
    this.set(EMPTY);
  }

  /** Reads the saved queue once. Safe to call often. */
  load(): Promise<void> {
    this.loaded ??= (async () => {
      const text = await this.storage.read();
      let events: QueuedEvent[] = [];
      let rejected: RejectedEvent[] = [];
      try {
        const parsed = JSON.parse(text ?? "{}") as { events?: unknown; rejected?: unknown };
        if (Array.isArray(parsed.events)) events = parsed.events.filter(isEvent);
        if (Array.isArray(parsed.rejected)) rejected = parsed.rejected.filter(isRejected);
      } catch {
        // A damaged file is the same as an empty queue.
      }
      const cutoff = this.now() - MAX_AGE_MS;
      const fresh = events.filter((e) => Date.parse(e.recordedAt) >= cutoff);
      // Whatever was queued while loading stays after what was saved.
      this.set({
        events: [...fresh, ...this.state.events],
        rejected: [...rejected, ...this.state.rejected],
      });
      if (fresh.length !== events.length) await this.save();
    })();
    return this.loaded;
  }

  private save(): Promise<void> {
    const text = JSON.stringify(this.state);
    this.writes = this.writes.then(() => this.storage.write(text)).catch(() => undefined);
    return this.writes;
  }

  pendingFor(userId: string): QueuedEvent[] {
    return this.state.events.filter((e) => e.userId === userId);
  }

  rejectedFor(userId: string): RejectedEvent[] {
    return this.state.rejected.filter((e) => e.userId === userId);
  }

  async enqueue(event: QueuedEvent): Promise<void> {
    await this.load();
    this.set({ ...this.state, events: [...this.state.events, event] });
    await this.save();
  }

  async dismiss(clientId: string): Promise<void> {
    await this.load();
    this.set({
      ...this.state,
      rejected: this.state.rejected.filter((r) => r.clientId !== clientId),
    });
    await this.save();
  }

  /** Sends the person's waiting events, oldest first, stopping at the first one that cannot be
   * sent yet. Two calls at once share one run. */
  flush(userId: string, send: (event: QueuedEvent) => Promise<SendResult>): Promise<FlushOutcome> {
    this.flushing ??= this.run(userId, send).finally(() => {
      this.flushing = null;
    });
    return this.flushing;
  }

  private async run(
    userId: string,
    send: (event: QueuedEvent) => Promise<SendResult>,
  ): Promise<FlushOutcome> {
    await this.load();
    let sent = 0;
    let refused = 0;
    for (const event of this.pendingFor(userId)) {
      const outcome = await send(event);
      if (outcome.result === "retry") break;
      const rest = this.state.events.filter((e) => e.clientId !== event.clientId);
      if (outcome.result === "sent") {
        sent += 1;
        this.set({ ...this.state, events: rest });
      } else {
        refused += 1;
        this.set({
          events: rest,
          rejected: [...this.state.rejected, { ...event, message: outcome.message }],
        });
      }
      await this.save();
    }
    return { sent, refused, waiting: this.pendingFor(userId).length };
  }
}

/** The app's queue. Tests build their own with a memory storage. */
export const attendanceQueue = new AttendanceQueue(fileStorage());
