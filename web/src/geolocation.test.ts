import { afterEach, describe, expect, it, vi } from "vitest";

import { POSITION_TIMEOUT_MS, readBrowserPosition } from "./geolocation";

afterEach(() => vi.useRealTimers());

describe("readBrowserPosition", () => {
  it("returns the position with a rounded accuracy", async () => {
    const getCurrentPosition = vi.fn<Geolocation["getCurrentPosition"]>((ok) =>
      ok({ coords: { latitude: 1.5, longitude: 2.5, accuracy: 12.6 } } as GeolocationPosition),
    );
    const geolocation = { getCurrentPosition };
    expect(await readBrowserPosition(5000, geolocation)).toEqual({
      latitude: 1.5,
      longitude: 2.5,
      accuracy_m: 13,
    });
    expect(getCurrentPosition.mock.calls[0]?.[2]).toMatchObject({
      enableHighAccuracy: false,
      timeout: 5000,
    });
  });

  it("is null without browser support, on refusal and on an error", async () => {
    expect(await readBrowserPosition(5000, undefined)).toBeNull();
    expect(
      await readBrowserPosition(5000, { getCurrentPosition: (_ok, fail) => fail?.({} as never) }),
    ).toBeNull();
    expect(
      await readBrowserPosition(5000, {
        getCurrentPosition: () => {
          throw new Error("boom");
        },
      }),
    ).toBeNull();
  });

  it("gives up when the browser never answers", async () => {
    vi.useFakeTimers();
    const pending = readBrowserPosition(POSITION_TIMEOUT_MS, { getCurrentPosition: () => {} });
    await vi.advanceTimersByTimeAsync(POSITION_TIMEOUT_MS + 1_100);
    expect(await pending).toBeNull();
  });
});
