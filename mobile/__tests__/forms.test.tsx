/** Form behaviour shared by the phone's screens: first error takes focus, buttons stay enabled,
 * a form sheet asks before dropping typed input. */
import { describe, expect, it, jest } from "@jest/globals";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { useState } from "react";
import { AccessibilityInfo } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { FormSheet } from "../src/admin/QuickCreate";
import { Button, TextField } from "../src/ui";
import { CheckRow, RadioRow } from "../src/ui/choices";
import { SwitchRow } from "../src/ui/forms";
import { Picker } from "../src/ui/Picker";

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

describe("choices mark a form sheet as edited (M2)", () => {
  function Holder({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
    return (
      <SafeAreaProvider
        initialMetrics={{
          frame: { x: 0, y: 0, width: 360, height: 700 },
          insets: { top: 0, left: 0, right: 0, bottom: 0 },
        }}
      >
        <FormSheet visible title="Add" onClose={onClose} testID="sheet">
          {children}
        </FormSheet>
      </SafeAreaProvider>
    );
  }
  async function askedAfter(children: React.ReactNode, act: () => Promise<void>) {
    const onClose = jest.fn();
    await render(<Holder onClose={onClose}>{children}</Holder>);
    await act();
    await fireEvent.press(screen.getAllByLabelText("Close")[0]!);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText("Discard changes?")).toBeTruthy();
  }
  it("a switch", async () => {
    await askedAfter(
      <SwitchRow label="Active" value={false} onChange={() => undefined} testID="sw" />,
      async () => {
        await fireEvent(screen.getByTestId("sw"), "valueChange", true);
      },
    );
  });
  it("a check row", async () => {
    await askedAfter(
      <CheckRow label="Notify" checked={false} onChange={() => undefined} testID="ck" />,
      async () => {
        await fireEvent.press(screen.getByTestId("ck"));
      },
    );
  });
  it("a radio row that was not chosen", async () => {
    await askedAfter(
      <RadioRow label="Monthly" checked={false} onChange={() => undefined} testID="rd" />,
      async () => {
        await fireEvent.press(screen.getByTestId("rd"));
      },
    );
  });
  it("a picker choice", async () => {
    await askedAfter(
      <Picker
        visible
        title="Branch"
        options={[{ key: "a", label: "Dhaka" }]}
        selected={null}
        onSelect={() => undefined}
        onClose={() => undefined}
        testID="pk"
      />,
      async () => {
        await fireEvent.press(screen.getByLabelText("Dhaka"));
      },
    );
  });
  it("does not mark the sheet when the same radio row is pressed again", async () => {
    const onClose = jest.fn();
    await render(
      <Holder onClose={onClose}>
        <RadioRow label="Monthly" checked onChange={() => undefined} testID="rd" />
      </Holder>,
    );
    await fireEvent.press(screen.getByTestId("rd"));
    await fireEvent.press(screen.getAllByLabelText("Close")[0]!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
