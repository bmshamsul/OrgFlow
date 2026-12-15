import { jest } from "@jest/globals";

/** Default test double: location is switched off and refused, so a test that does not care about
 * the position checks in without one. A test that does overrides these functions. */
export const Accuracy = {
  Lowest: 1,
  Low: 2,
  Balanced: 3,
  High: 4,
  Highest: 5,
  BestForNavigation: 6,
};
export const PermissionStatus = {
  UNDETERMINED: "undetermined",
  GRANTED: "granted",
  DENIED: "denied",
};
export const getForegroundPermissionsAsync = jest.fn(async () => ({
  status: "denied",
  granted: false,
  canAskAgain: false,
  expires: "never",
}));
export const requestForegroundPermissionsAsync = jest.fn(async () => ({
  status: "denied",
  granted: false,
  canAskAgain: false,
  expires: "never",
}));
export const hasServicesEnabledAsync = jest.fn(async () => true);
export const getCurrentPositionAsync = jest.fn(async () => {
  throw new Error("no position");
});
export const getLastKnownPositionAsync = jest.fn(async () => null);
