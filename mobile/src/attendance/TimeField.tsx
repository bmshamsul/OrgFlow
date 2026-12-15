/** A time of day typed as 09:30 (24 hours). A small text field, because the phone has no shared time
 * picker: "9", "930", "9:30" and "0930" all work and are tidied when the field loses focus. */
import { TextField } from "../ui";
import { t } from "../strings";
import { parseTime } from "./model";

export function TimeField({
  label,
  value,
  onChange,
  error,
  helper,
  testID,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  helper?: string;
  testID?: string;
}) {
  return (
    <TextField
      label={label}
      value={value}
      onChangeText={onChange}
      onBlur={() => {
        const parsed = parseTime(value);
        if (parsed && parsed !== value) onChange(parsed);
      }}
      placeholder="09:00"
      keyboardType="numbers-and-punctuation"
      maxLength={5}
      error={error ?? (value && !parseTime(value) ? t("attCorrectionTimeInvalid") : undefined)}
      helper={helper}
      testID={testID}
    />
  );
}
