/**
 * The only persistent storage of the app (security-architecture.md 3a.2): the server address and
 * the refresh token, in ``expo-secure-store`` (Android Keystore-backed). The access token is kept in
 * memory only. Auto-backup is off (``app.json`` ``allowBackup: false``).
 */
import * as SecureStore from "expo-secure-store";

const SERVER = "orgflow.server";
const REFRESH = "orgflow.refresh_token";

export type Storage = {
  getServer(): Promise<string | null>;
  setServer(url: string): Promise<void>;
  clearServer(): Promise<void>;
  getRefreshToken(): Promise<string | null>;
  setRefreshToken(token: string): Promise<void>;
  clearRefreshToken(): Promise<void>;
};

export const secureStorage: Storage = {
  getServer: () => SecureStore.getItemAsync(SERVER),
  setServer: (url) => SecureStore.setItemAsync(SERVER, url),
  clearServer: () => SecureStore.deleteItemAsync(SERVER),
  getRefreshToken: () => SecureStore.getItemAsync(REFRESH),
  setRefreshToken: (token) => SecureStore.setItemAsync(REFRESH, token),
  clearRefreshToken: () => SecureStore.deleteItemAsync(REFRESH),
};
