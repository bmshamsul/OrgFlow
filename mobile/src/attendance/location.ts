/** Where the phone is, for the check-in area flag on a check-in or check-out (ATT-01, DR-27).
 *
 * The position is optional and never in the way. The person is asked once, with an explanation in
 * the app first (``confirmAsk``), before the system's own question. A refusal, a slow signal, a
 * switched-off location service or any error means the check-in is recorded without a position, and
 * the card says so in one short line. Only the foreground permission is used; the app never reads
 * the position in the background.
 *
 * The answer is "a position or nothing"; the server never rejects a check-in for a missing or
 * distant position, it only flags one outside the branch area. */
import * as ExpoLocation from "expo-location";

export type Position = { latitude: number; longitude: number; accuracyM: number };

/** Why there is no position: the person said no, or the phone could not tell in time. */
export type LocationNote = "denied" | "unavailable";

export type LocationResult = { position: Position | null; note: LocationNote | null };

/** How long a check-in waits for the phone to find its position. */
export const LOCATION_TIMEOUT_MS = 5_000;
/** A remembered position older than this is not used instead of a fresh one. */
export const LAST_KNOWN_MAX_AGE_MS = 2 * 60_000;

type Reading = ExpoLocation.LocationObject | null;

function toPosition(reading: Reading): Position | null {
  const coords = reading?.coords;
  if (!coords || !Number.isFinite(coords.latitude) || !Number.isFinite(coords.longitude)) {
    return null;
  }
  const accuracy = coords.accuracy;
  return {
    latitude: coords.latitude,
    longitude: coords.longitude,
    // A phone that does not know its accuracy reports null or a negative number.
    accuracyM: typeof accuracy === "number" && accuracy >= 0 ? Math.round(accuracy) : 0,
  };
}

/** The result of ``work`` or ``null`` once ``ms`` have passed (the work is not cancelled). */
function within<T>(work: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

/** The position now (balanced accuracy), else the last one the phone knows, else ``null``. */
export async function readPosition(
  timeoutMs: number = LOCATION_TIMEOUT_MS,
): Promise<Position | null> {
  const fresh = await within(
    // No Google "turn on Location Accuracy" dialog: it would pause the app (and the check-in) until
    // answered. A phone set to device-only location still gives a position, or none in time.
    ExpoLocation.getCurrentPositionAsync({
      accuracy: ExpoLocation.Accuracy.Balanced,
      mayShowUserSettingsDialog: false,
    }),
    timeoutMs,
  );
  const position = toPosition(fresh);
  if (position) return position;
  const known = await within(
    ExpoLocation.getLastKnownPositionAsync({ maxAge: LAST_KNOWN_MAX_AGE_MS }),
    1_000,
  );
  return toPosition(known);
}

export type PermissionState = "granted" | "ask" | "denied";

/** ``ask`` only while the system has never been asked; after one answer it is ``granted`` or
 * ``denied`` and the app does not ask again. */
export async function permissionState(): Promise<PermissionState> {
  try {
    const current = await ExpoLocation.getForegroundPermissionsAsync();
    if (current.granted) return "granted";
    return current.status === ExpoLocation.PermissionStatus.UNDETERMINED && current.canAskAgain
      ? "ask"
      : "denied";
  } catch {
    return "denied";
  }
}

/** The position for a check-in. ``confirmAsk`` shows the explanation and resolves ``true`` when the
 * person agrees to be asked; it is called at most once, before the system question. */
export async function currentLocation(
  confirmAsk: () => Promise<boolean> = async () => true,
): Promise<LocationResult> {
  try {
    let state = await permissionState();
    if (state === "ask") {
      if (!(await confirmAsk())) return { position: null, note: "denied" };
      const answer = await ExpoLocation.requestForegroundPermissionsAsync();
      state = answer.granted ? "granted" : "denied";
    }
    if (state !== "granted") return { position: null, note: "denied" };
    if (!(await ExpoLocation.hasServicesEnabledAsync())) {
      return { position: null, note: "unavailable" };
    }
    const position = await readPosition();
    return position ? { position, note: null } : { position: null, note: "unavailable" };
  } catch {
    return { position: null, note: "unavailable" };
  }
}
