import { describe, expect, it, jest } from "@jest/globals";
import { render, screen, waitFor } from "@testing-library/react-native";
import * as SecureStore from "expo-secure-store";

import Home from "../app/index";

jest.mock("expo-secure-store", () => ({
  setItemAsync: jest.fn(async () => undefined),
  getItemAsync: jest.fn(async () => null),
  deleteItemAsync: jest.fn(async () => undefined),
}));
const mockHealth = jest.fn<(...args: unknown[]) => Promise<unknown>>();
jest.mock("@orgflow/api-client", () => ({ health: (...args: unknown[]) => mockHealth(...args) }));

describe("Home", () => {
  it("shows the server status", async () => {
    mockHealth.mockResolvedValueOnce({ data: { status: "ok" } });
    await render(<Home />);
    await waitFor(() =>
      expect(screen.getByTestId("status").props.children).toBe("Server status: ok"),
    );
  });

  it("never shows a success-like status for an empty response", async () => {
    mockHealth.mockResolvedValueOnce({ data: undefined });
    await render(<Home />);
    await waitFor(() =>
      expect(screen.getByTestId("status").props.children).toBe("Unexpected server response"),
    );
  });

  it("shows unreachable when the request fails", async () => {
    mockHealth.mockRejectedValueOnce(new Error("network"));
    await render(<Home />);
    await waitFor(() =>
      expect(screen.getByTestId("status").props.children).toBe("Server not reachable"),
    );
  });

  it("can mock secure storage for token tests", async () => {
    await SecureStore.setItemAsync("k", "v");
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith("k", "v");
  });
});
