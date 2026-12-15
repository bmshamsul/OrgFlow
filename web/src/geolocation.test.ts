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

  it("sends no position when the accuracy is a network guess or not a number", async () => {
    const answer = (accuracy: number) => ({
      getCurrentPosition: (ok: PositionCallback) =>
        ok({ coords: { latitude: 1, longitude: 2, accuracy } } as GeolocationPosition),
    });
    expect(await readBrowserPosition(5000, answer(300_000))).toBeNull();
    expect(await readBrowserPosition(5000, answer(Number.NaN))).toBeNull();
    expect(await readBrowserPosition(5000, answer(Number.POSITIVE_INFINITY))).toBeNull();
    expect((await readBrowserPosition(5000, answer(100_000)))?.accuracy_m).toBe(100_000);
  });

  it("gives up when the browser never answers", async () => {
    vi.useFakeTimers();
    const pending = readBrowserPosition(POSITION_TIMEOUT_MS, { getCurrentPosition: () => {} });
    await vi.advanceTimersByTimeAsync(POSITION_TIMEOUT_MS + 1_100);
    expect(await pending).toBeNull();
  });
});
