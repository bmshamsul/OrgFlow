/** Form behaviour shared by the phone's screens: first error takes focus, buttons stay enabled,
 * a form sheet asks before dropping typed input. */
import { describe, expect, it, jest } from "@jest/globals";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { useState } from "react";
import { AccessibilityInfo } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { FormSheet } from "../src/admin/QuickCreate";
import { Button, TextField } from "../src/ui";

function Demo() {
  const [tried, setTried] = useState(false);
  return (
    <>
      <TextField
        label="Name"
        value=""
        onChangeText={() => undefined}
        testID="a"
        error={tried ? "Enter a name." : undefined}
      />
      <TextField
        label="Email"
        value=""
        onChangeText={() => undefined}
        testID="b"
        error={tried ? "Enter an email." : undefined}
      />
      <Button label="Save" onPress={() => setTried(true)} testID="save" />
    </>
  );
}

describe("a failed submit", () => {
  it("keeps the button enabled, shows the errors and focuses only the first field", async () => {
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility");
    await render(<Demo />);
    expect(screen.getByTestId("save").props.accessibilityState.disabled).toBe(false);
    await fireEvent.press(screen.getByTestId("save"));
    expect(screen.getByText("Enter a name.")).toBeTruthy();
    expect(screen.getByText("Enter an email.")).toBeTruthy();
    expect(screen.getByTestId("a").props.accessibilityState).toMatchObject({ invalid: true });
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce.mock.calls[0]?.[0]).toBe("Name. Enter a name.");
  });
});

describe("a form sheet", () => {
  function Sheet({ onClose }: { onClose: () => void }) {
    return (
      <SafeAreaProvider
        initialMetrics={{
          frame: { x: 0, y: 0, width: 360, height: 700 },
          insets: { top: 0, left: 0, right: 0, bottom: 0 },
        }}
      >
        <FormSheet visible title="Add" onClose={onClose} testID="sheet">
          <TextField label="Name" value="" onChangeText={() => undefined} testID="field" />
        </FormSheet>
      </SafeAreaProvider>
    );
  }

  it("closes at once when nothing was typed", async () => {
    const onClose = jest.fn();
    await render(<Sheet onClose={onClose} />);
    await fireEvent.press(screen.getAllByLabelText("Close")[0]!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("asks 'Discard changes?' once something was typed", async () => {
    const onClose = jest.fn();
    await render(<Sheet onClose={onClose} />);
    await fireEvent.changeText(screen.getByTestId("field"), "Rina");
    await fireEvent.press(screen.getAllByLabelText("Close")[0]!);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText("Discard changes?")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("discard-confirm-cancel"));
    expect(screen.queryByText("Discard changes?")).toBeNull();
    await fireEvent.press(screen.getAllByLabelText("Close")[0]!);
    await fireEvent.press(screen.getByTestId("discard-confirm-confirm"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("a button with something missing", () => {
  it("stays enabled, names what is missing on press and does not run the action", async () => {
    const onPress = jest.fn();
    await render(<Button label="Save" missing="Enter a name." onPress={onPress} testID="save" />);
    expect(screen.getByTestId("save").props.accessibilityState.disabled).toBe(false);
    expect(screen.queryByTestId("save-missing")).toBeNull();
    await fireEvent.press(screen.getByTestId("save"));
    expect(screen.getByTestId("save-missing")).toHaveTextContent("Enter a name.");
    expect(onPress).not.toHaveBeenCalled();
  });
});
