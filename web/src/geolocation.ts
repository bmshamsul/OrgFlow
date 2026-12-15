/** The browser's position for a web check-in (ATT-01, DR-27). Optional and never in the way: the
 * browser asks the person itself, a refusal, a slow signal or a browser without location support
 * gives ``null``, and the check-in goes on without a position. The page that asked says so. */
export type BrowserPosition = { latitude: number; longitude: number; accuracy_m: number };

export const POSITION_TIMEOUT_MS = 5_000;

export function readBrowserPosition(
  timeoutMs: number = POSITION_TIMEOUT_MS,
  geolocation: Pick<Geolocation, "getCurrentPosition"> | undefined = typeof navigator ===
  "undefined"
    ? undefined
    : navigator.geolocation,
): Promise<BrowserPosition | null> {
  if (!geolocation) return Promise.resolve(null);
  return new Promise((resolve) => {
    // The browser's own timeout starts only after the person answers its question; this one is
    // the wall clock the check-in waits.
    const giveUp = setTimeout(() => resolve(null), timeoutMs + 1_000);
    const done = (value: BrowserPosition | null) => {
      clearTimeout(giveUp);
      resolve(value);
    };
    try {
      geolocation.getCurrentPosition(
        (position) => {
          const { latitude, longitude, accuracy } = position.coords;
          done(
            Number.isFinite(latitude) && Number.isFinite(longitude)
              ? {
                  latitude,
                  longitude,
                  accuracy_m: Number.isFinite(accuracy) && accuracy >= 0 ? Math.round(accuracy) : 0,
                }
              : null,
          );
        },
        () => done(null),
        { enableHighAccuracy: false, timeout: timeoutMs, maximumAge: 120_000 },
      );
    } catch {
      done(null);
    }
  });
}
