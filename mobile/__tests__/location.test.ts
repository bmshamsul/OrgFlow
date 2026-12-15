/** The position of a check-in (ATT-01, DR-27): asked once with an explanation, read within a few
 * seconds, and never in the way. */
import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import * as Location from "expo-location";

import {
  currentLocation,
  LOCATION_TIMEOUT_MS,
  permissionState,
  readPosition,
} from "../src/attendance/location";

const mocked = Location as unknown as {
  getForegroundPermissionsAsync: jest.Mock<() => Promise<unknown>>;
  requestForegroundPermissionsAsync: jest.Mock<() => Promise<unknown>>;
  hasServicesEnabledAsync: jest.Mock<() => Promise<boolean>>;
  getCurrentPositionAsync: jest.Mock<(options: unknown) => Promise<unknown>>;
  getLastKnownPositionAsync: jest.Mock<(options: unknown) => Promise<unknown>>;
};

const permission = (status: "granted" | "denied" | "undetermined", canAskAgain = true) => ({
  status,
  granted: status === "granted",
  canAskAgain,
  expires: "never",
});
const fix = (accuracy: number | null = 12.4) => ({
  coords: { latitude: 23.81, longitude: 90.41, accuracy },
  timestamp: 1,
});

beforeEach(() => {
  mocked.hasServicesEnabledAsync.mockResolvedValue(true);
  mocked.getLastKnownPositionAsync.mockResolvedValue(null);
});

afterEach(() => {
  jest.useRealTimers();
});

describe("permission", () => {
  it("is asked about only while the system has never been asked", async () => {
    mocked.getForegroundPermissionsAsync.mockResolvedValue(permission("undetermined"));
    expect(await permissionState()).toBe("ask");
    mocked.getForegroundPermissionsAsync.mockResolvedValue(permission("denied", true));
    expect(await permissionState()).toBe("denied");
    mocked.getForegroundPermissionsAsync.mockResolvedValue(permission("granted"));
    expect(await permissionState()).toBe("granted");
    mocked.getForegroundPermissionsAsync.mockRejectedValue(new Error("no module"));
    expect(await permissionState()).toBe("denied");
  });
});

describe("currentLocation", () => {
  it("returns the position with a rounded accuracy when permission is granted", async () => {
    mocked.getForegroundPermissionsAsync.mockResolvedValue(permission("granted"));
    mocked.getCurrentPositionAsync.mockResolvedValue(fix());
    const asked = jest.fn(async () => true);
    expect(await currentLocation(asked)).toEqual({
      position: { latitude: 23.81, longitude: 90.41, accuracyM: 12 },
      note: null,
    });
    expect(asked).not.toHaveBeenCalled(); // already allowed: no explanation, no question
    expect(mocked.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
    // Balanced accuracy, and never the system dialog that would pause the check-in.
    expect(mocked.getCurrentPositionAsync).toHaveBeenCalledWith({
      accuracy: 3,
      mayShowUserSettingsDialog: false,
    });
  });

  it("explains first, then asks the system, then reads the position", async () => {
    const order: string[] = [];
    mocked.getForegroundPermissionsAsync.mockResolvedValue(permission("undetermined"));
    mocked.requestForegroundPermissionsAsync.mockImplementation(async () => {
      order.push("system");
      return permission("granted");
    });
    mocked.getCurrentPositionAsync.mockResolvedValue(fix(null));
    const result = await currentLocation(async () => {
      order.push("explain");
      return true;
    });
    expect(order).toEqual(["explain", "system"]);
    expect(result.position?.accuracyM).toBe(0); // an unknown accuracy is sent as 0
  });

  it("sends no position when the phone only has a network guess", async () => {
    mocked.getForegroundPermissionsAsync.mockResolvedValue(permission("granted"));
    mocked.getCurrentPositionAsync.mockResolvedValue(fix(300_000));
    expect(await currentLocation()).toEqual({ position: null, note: "unavailable" });
    mocked.getCurrentPositionAsync.mockResolvedValue(fix(Number.NaN));
    expect(await currentLocation()).toEqual({ position: null, note: "unavailable" });
  });

  it("does not show the explanation again after the person said not now", async () => {
    mocked.getForegroundPermissionsAsync.mockResolvedValue(permission("undetermined"));
    const declined = jest.fn();
    expect(await currentLocation(async () => false, false, declined)).toEqual({
      position: null,
      note: "denied",
    });
    expect(declined).toHaveBeenCalledTimes(1);
    const asked = jest.fn(async () => true);
    expect(await currentLocation(asked, true)).toEqual({ position: null, note: "denied" });
    expect(asked).not.toHaveBeenCalled();
  });

  it("goes on without a position when the person says no to the explanation", async () => {
    mocked.getForegroundPermissionsAsync.mockResolvedValue(permission("undetermined"));
    mocked.requestForegroundPermissionsAsync.mockClear();
    expect(await currentLocation(async () => false)).toEqual({ position: null, note: "denied" });
    expect(mocked.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  });

  it("goes on without a position when the system question is refused", async () => {
    mocked.getForegroundPermissionsAsync.mockResolvedValue(permission("undetermined"));
    mocked.requestForegroundPermissionsAsync.mockResolvedValue(permission("denied", false));
    expect(await currentLocation(async () => true)).toEqual({ position: null, note: "denied" });
  });

  it("does not ask again after a refusal", async () => {
    mocked.getForegroundPermissionsAsync.mockResolvedValue(permission("denied", true));
    mocked.requestForegroundPermissionsAsync.mockClear();
    const asked = jest.fn(async () => true);
    expect(await currentLocation(asked)).toEqual({ position: null, note: "denied" });
    expect(asked).not.toHaveBeenCalled();
    expect(mocked.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  });

  it("says unavailable when location services are off or the phone errors", async () => {
    mocked.getForegroundPermissionsAsync.mockResolvedValue(permission("granted"));
    mocked.hasServicesEnabledAsync.mockResolvedValue(false);
    expect(await currentLocation()).toEqual({ position: null, note: "unavailable" });
    mocked.hasServicesEnabledAsync.mockRejectedValue(new Error("boom"));
    expect(await currentLocation()).toEqual({ position: null, note: "unavailable" });
  });
});

describe("readPosition", () => {
  it("gives up after the timeout and uses the last known position", async () => {
    jest.useFakeTimers();
    mocked.getCurrentPositionAsync.mockImplementation(() => new Promise(() => undefined));
    mocked.getLastKnownPositionAsync.mockResolvedValue(fix(30));
    const pending = readPosition();
    await jest.advanceTimersByTimeAsync(LOCATION_TIMEOUT_MS + 10);
    expect(await pending).toEqual({ latitude: 23.81, longitude: 90.41, accuracyM: 30 });
    expect(mocked.getLastKnownPositionAsync).toHaveBeenCalledWith({ maxAge: 120000 });
  });

  it("is null when nothing is known in time", async () => {
    jest.useFakeTimers();
    mocked.getCurrentPositionAsync.mockImplementation(() => new Promise(() => undefined));
    mocked.getLastKnownPositionAsync.mockResolvedValue(null);
    const pending = readPosition(1000);
    await jest.advanceTimersByTimeAsync(1100);
    expect(await pending).toBeNull();
  });

  it("falls back when reading fails", async () => {
    mocked.getCurrentPositionAsync.mockRejectedValue(new Error("no fix"));
    mocked.getLastKnownPositionAsync.mockResolvedValue(fix(5));
    expect((await readPosition())?.accuracyM).toBe(5);
  });
});
