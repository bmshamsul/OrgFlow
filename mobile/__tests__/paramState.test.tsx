/** List state kept in the route: search, filters and flags survive a remount (UI review M10). */
import { describe, expect, it } from "@jest/globals";
import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import { useGlobalSearchParams } from "expo-router";
import { renderRouter } from "expo-router/testing-library";
import { Pressable, Text, TextInput, View } from "react-native";

import { useParamFlag, useParamSearch, useParamState } from "../src/paramState";

function List() {
  const [status, setStatus] = useParamState("status", "pending");
  const [overdue, setOverdue] = useParamFlag("overdue");
  const [q, setQ] = useParamSearch("q", 0);
  const shown = useGlobalSearchParams();
  return (
    <View>
      <Text testID="status">{status}</Text>
      <Text testID="overdue">{overdue ? "yes" : "no"}</Text>
      <Text testID="route">{JSON.stringify(shown)}</Text>
      <TextInput testID="q" value={q} onChangeText={setQ} />
      <Pressable testID="approved" onPress={() => setStatus("approved")} />
      <Pressable testID="pending" onPress={() => setStatus("pending")} />
      <Pressable testID="flag" onPress={() => setOverdue(true)} />
    </View>
  );
}

describe("list state in the route", () => {
  it("reads the start state from the route and leaves defaults out of it", async () => {
    await renderRouter({ index: List }, { initialUrl: "/?status=approved&overdue=1&q=ann" });
    expect(screen.getByTestId("status")).toHaveTextContent("approved");
    expect(screen.getByTestId("overdue")).toHaveTextContent("yes");
    expect(screen.getByTestId("q").props.value).toBe("ann");
    await fireEvent.press(screen.getByTestId("pending"));
    expect(screen.getByTestId("status")).toHaveTextContent("pending");
    expect(JSON.parse(screen.getByTestId("route").props.children as string)).not.toHaveProperty(
      "status",
    );
  });

  it("writes a choice and typed search into the route", async () => {
    await renderRouter({ index: List }, { initialUrl: "/" });
    expect(screen.getByTestId("status")).toHaveTextContent("pending");
    await fireEvent.press(screen.getByTestId("approved"));
    await fireEvent.press(screen.getByTestId("flag"));
    await fireEvent.changeText(screen.getByTestId("q"), "omar");
    await waitFor(() => {
      const route = JSON.parse(screen.getByTestId("route").props.children as string);
      expect(route).toMatchObject({ status: "approved", overdue: "1", q: "omar" });
    });
  });
});
