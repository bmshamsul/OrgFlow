/** Where the phone is, for the geofence flag on a check-in.
 *
 * No location library is approved yet (DR-47), so there is none: this returns ``null`` and the
 * check-in is sent without a position, which the server accepts (it flags a position outside the
 * branch area; no position is never flagged). When the decision is made, only the body of this
 * function changes: return ``{ latitude, longitude, accuracyM }`` from the library, ask for the
 * permission at the moment of the check-in, and give up quickly (a few seconds) so a poor signal
 * never delays or blocks a check-in. */
export type Position = { latitude: number; longitude: number; accuracyM: number };

export async function currentLocation(): Promise<Position | null> {
  return null;
}
