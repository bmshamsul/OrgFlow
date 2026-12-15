/** Attendance settings (attendance.settings.manage): web check-in, the late and early-leave grace,
 * when an open check-in is closed automatically and the default shift. The check-in areas have their
 * own screen. */
import {
  attendanceSettingsGet,
  attendanceSettingsUpdate,
  attendanceShiftsList,
} from "@orgflow/api-client";
import { MapPin } from "lucide-react-native";
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { call, errorText, fieldErrors, useLoad, type Outcome } from "../admin/api";
import { t } from "../strings";
import { space } from "../theme";
import {
  Button,
  ErrorText,
  ListGroup,
  ListRow,
  Picker,
  PickerField,
  Screen,
  SectionCard,
  Skeleton,
  Snackbar,
  SwitchRow,
  TextField,
} from "../ui";
import type { Settings, Shift } from "./model";

type Draft = {
  web: boolean;
  late: string;
  early: string;
  close: string;
  shift: string;
};

const draftOf = (s: Settings): Draft => ({
  web: s.web_checkin_enabled,
  late: String(s.late_after_minutes),
  early: String(s.early_leave_minutes),
  close: String(s.auto_close_after_hours),
  shift: s.default_shift_id ?? "",
});

const whole = (text: string): number | null =>
  /^\d{1,3}$/.test(text.trim()) ? Number(text) : null;

export function AttendanceSettings() {
  const loaded = useLoad(() => call(attendanceSettingsGet()), "settings");
  const shifts = useLoad(() => call(attendanceShiftsList()), "settings-shifts");
  const [edits, setEdits] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const [local, setLocal] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [picking, setPicking] = useState(false);
  const fields = { ...fieldErrors(failure), ...local };
  const list = ((shifts.data as unknown as Shift[] | null) ?? []).filter((s) => s.is_active);

  // The form starts from what the server has; the first edit makes its own copy.
  const draft = edits ?? (loaded.data ? draftOf(loaded.data as unknown as Settings) : null);
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    if (draft) setEdits({ ...draft, [key]: value });
  };

  async function save() {
    if (!draft) return;
    const late = whole(draft.late);
    const early = whole(draft.early);
    const close = whole(draft.close);
    const errors: Record<string, string> = {};
    if (late === null) errors.late_after_minutes = t("attGeofenceNumber");
    if (early === null) errors.early_leave_minutes = t("attGeofenceNumber");
    if (close === null) errors.auto_close_after_hours = t("attGeofenceNumber");
    setLocal(errors);
    setFailure(null);
    if (late === null || early === null || close === null) return;
    setBusy(true);
    const result = await call(
      attendanceSettingsUpdate({
        body: {
          web_checkin_enabled: draft.web,
          late_after_minutes: late,
          early_leave_minutes: early,
          auto_close_after_hours: close,
          default_shift_id: draft.shift || null,
        },
      }),
    );
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    setEdits(draftOf(result.data as unknown as Settings));
    setMessage(t("attSettingsSaved"));
  }

  return (
    <Screen
      testID="att-settings"
      overlay={
        <Snackbar message={message} onDismiss={() => setMessage("")} testID="att-settings-flash" />
      }
    >
      {draft ? (
        <>
          <SectionCard>
            <View style={styles.gap}>
              <SwitchRow
                label={t("attSettingsWeb")}
                help={t("attSettingsWebHelp")}
                value={draft.web}
                onChange={(v) => set("web", v)}
                testID="att-setting-web"
              />
              <TextField
                label={t("attSettingsLate")}
                helper={t("attSettingsLateHelp")}
                value={draft.late}
                onChangeText={(v) => set("late", v)}
                keyboardType="number-pad"
                error={fields.late_after_minutes}
                testID="att-setting-late"
              />
              <TextField
                label={t("attSettingsEarly")}
                helper={t("attSettingsEarlyHelp")}
                value={draft.early}
                onChangeText={(v) => set("early", v)}
                keyboardType="number-pad"
                error={fields.early_leave_minutes}
                testID="att-setting-early"
              />
              <TextField
                label={t("attSettingsAutoClose")}
                helper={t("attSettingsAutoCloseHelp")}
                value={draft.close}
                onChangeText={(v) => set("close", v)}
                keyboardType="number-pad"
                error={fields.auto_close_after_hours}
                testID="att-setting-close"
              />
              <PickerField
                label={t("attSettingsDefaultShift")}
                value={list.find((s) => s.id === draft.shift)?.name ?? ""}
                placeholder={t("attSettingsNoShift")}
                onPress={() => setPicking(true)}
                error={fields.default_shift_id}
                testID="att-setting-shift"
              />
            </View>
          </SectionCard>
          {failure && !failure.ok && Object.keys(fieldErrors(failure)).length === 0 ? (
            <ErrorText testID="att-settings-error">{errorText(failure)}</ErrorText>
          ) : null}
          <Button
            label={t("save")}
            busy={busy}
            onPress={() => void save()}
            testID="att-settings-save"
          />
          <SectionCard padded={false}>
            <ListGroup>
              <ListRow
                icon={MapPin}
                title={t("attSettingsGeofences")}
                subtitle={t("attSettingsGeofencesHint")}
                onPress={() => router.push("/attendance/geofences")}
                testID="att-open-geofences"
              />
            </ListGroup>
          </SectionCard>
          <Picker
            visible={picking}
            title={t("attSettingsDefaultShift")}
            options={list.map((s) => ({
              key: s.id,
              label: s.name,
              detail: `${s.start_time} - ${s.end_time}`,
            }))}
            selected={draft.shift || null}
            clearLabel={t("attSettingsNoShift")}
            onClose={() => setPicking(false)}
            onSelect={(key) => {
              set("shift", key ?? "");
              setPicking(false);
            }}
            testID="picker-att-shift"
          />
        </>
      ) : loaded.failed ? (
        <ErrorText>{t("loadFailed")}</ErrorText>
      ) : (
        <Skeleton height={200} />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({ gap: { gap: space.lg } });
