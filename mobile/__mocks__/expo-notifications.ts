import { jest } from "@jest/globals";

/** Default test double: push is not granted and no message arrives. Tests override what they use. */
export const AndroidImportance = { DEFAULT: 3, HIGH: 4 };
export const getPermissionsAsync = jest.fn(async () => ({ granted: false, canAskAgain: true }));
export const requestPermissionsAsync = jest.fn(async () => ({
  granted: false,
  canAskAgain: false,
}));
export const getExpoPushTokenAsync = jest.fn(async () => ({
  type: "expo",
  data: "ExponentPushToken[testtesttesttest]",
}));
export const getDevicePushTokenAsync = jest.fn(async () => ({
  type: "android",
  data: "fcm-device-token-test:APA91bExample",
}));
export const addPushTokenListener = jest.fn(() => ({ remove: jest.fn() }));
export const setNotificationChannelAsync = jest.fn(async () => null);
export const setNotificationHandler = jest.fn();
export const addNotificationResponseReceivedListener = jest.fn(() => ({ remove: jest.fn() }));
export const addNotificationReceivedListener = jest.fn(() => ({ remove: jest.fn() }));
export const getLastNotificationResponse = jest.fn(() => null);
