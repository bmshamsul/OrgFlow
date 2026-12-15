/** Ask for a correction of a day (own, or for someone in scope), or add a record on someone's behalf
 * (HR). The person gives the whole day: when they came in and when they left, and why. Times are the
 * clock of the organization; the server reads them in its time zone. */
import {
  attendanceCorrectionsCreate,
  attendanceEmployeeHistory,
  attendanceEmployeeRecordCreate,
  attendanceMyCorrectionsCreate,
  attendanceMyHistory,
  attendanceMyToday,
} from "@orgflow/api-client";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { call, errorText, fieldErrors, useLoad, type Outcome } from "../admin/api";
import { flash } from "../admin/flash";
import { t } from "../strings";
import { space } from "../theme";
import {
  Button,
  DateField,
  ErrorText,
  Screen,
  SectionCard,
  SwitchRow,
  TextField,
  Txt,
} from "../ui";
import { RecordLines } from "./MonthView";
import { TimeField } from "./TimeField";
import { NOTE_LIMIT, monthOf, parseTime, wallTime, type History, type Today } from "./model";

export function CorrectionForm() {
  const params = useLocalSearchParams<{
    date?: string;
    employee?: string;
    name?: string;
    mode?: string;
  }>();
  const onBehalf = Boolean(params.employee);
  const addRecord = params.mode === "record" && onBehalf;
  const today = useLoad(() => call(attendanceMyToday()), "form-today");
  const info = (today.data as unknown as Today | null) ?? null;
  const [day, setDay] = useState(params.date ?? "");
  const [checkIn, setCheckIn] = useState("");
  const [checkOut, setCheckOut] = useState("");
  const [stillIn, setStillIn] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const [local, setLocal] = useState<Record<string, string>>({});
  const fields = { ...fieldErrors(failure), ...local };

  // What is recorded now for the chosen day, so the person sees what they are correcting.
  const month = day ? monthOf(day) : "";
  const history = useLoad(
    async () =>
      (params.employee
        ? await call(
            attendanceEmployeeHistory({ path: { employee_id: params.employee }, query: { month } }),
          )
        : await call(attendanceMyHistory({ query: { month } }))) as unknown as Outcome<History>,
    `${params.employee ?? "me"}|${month}`,
    Boolean(month),
  );
  const recorded = history.data?.days.find((d) => d.date === day) ?? null;
  const zone = info?.time_zone ?? "";

  const inTime = parseTime(checkIn);
  const outTime = parseTime(checkOut);
  const nextDay = Boolean(inTime && outTime && outTime <= inTime);

  async function send() {
    const errors: Record<string, string> = {};
    if (!day) errors.work_date = t("attCorrectionDayRequired");
    else if (info && day > info.date) errors.work_date = t("attCorrectionDayFuture");
    if (!inTime) errors.check_in_at = t("attCorrectionTimeInvalid");
    if (!(addRecord && stillIn) && !outTime) errors.check_out_at = t("attCorrectionTimeInvalid");
    if (!reason.trim()) errors.reason = t("attCorrectionReasonRequired");
    setLocal(errors);
    setFailure(null);
    if (Object.keys(errors).length > 0 || !inTime) return;
    setBusy(true);
    const startAt = wallTime(day, inTime);
    const endAt = outTime ? wallTime(day, outTime, nextDay) : undefined;
    let result: Outcome<unknown>;
    if (addRecord && params.employee) {
      result = await call(
        attendanceEmployeeRecordCreate({
          path: { employee_id: params.employee },
          body: {
            check_in_at: startAt,
            ...(stillIn || !endAt ? {} : { check_out_at: endAt }),
            note: reason.trim(),
          },
        }),
      );
    } else if (params.employee) {
      result = await call(
        attendanceCorrectionsCreate({
          body: {
            employee_id: params.employee,
            work_date: day,
            check_in_at: startAt,
            check_out_at: endAt ?? "",
            reason: reason.trim(),
          },
        }),
      );
    } else {
      result = await call(
        attendanceMyCorrectionsCreate({
          body: {
            work_date: day,
            check_in_at: startAt,
            check_out_at: endAt ?? "",
            reason: reason.trim(),
          },
        }),
      );
    }
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    flash(addRecord ? t("attRecordAdded") : t("attCorrectionSent"));
    router.back();
  }

  return (
    <Screen testID="att-correction-form">
      <Txt variant="secondary" tone="secondary">
        {addRecord ? t("attRecordNewHelp") : t("attCorrectionHelp")}
      </Txt>
      {params.name ? (
        <Txt variant="label" testID="att-correction-for">
          {t("attCorrectionFor", { name: params.name })}
        </Txt>
      ) : null}

      <DateField
        label={t("attCorrectionDay")}
        value={day}
        onChange={(v) => {
          setDay(v);
          setLocal((e) => ({ ...e, work_date: "" }));
        }}
        error={fields.work_date}
        testID="att-correction-day"
      />

      {day ? (
        <SectionCard title={t("attCorrectionCurrent")} testID="att-correction-current">
          {recorded ? (
            <RecordLines records={recorded.records ?? []} zone={zone} />
          ) : (
            <Txt variant="body" tone="secondary">
              {history.loading ? t("loading") : t("attDayNoRecords")}
            </Txt>
          )}
        </SectionCard>
      ) : null}

      <TimeField
        label={t("attCorrectionIn")}
        value={checkIn}
        onChange={setCheckIn}
        error={fields.check_in_at}
        testID="att-correction-in"
      />
      {addRecord ? (
        <SwitchRow
          label={t("attRecordOpenOut")}
          value={stillIn}
          onChange={setStillIn}
          testID="att-record-open"
        />
      ) : null}
      {!(addRecord && stillIn) ? (
        <TimeField
          label={t("attCorrectionOut")}
          value={checkOut}
          onChange={setCheckOut}
          error={fields.check_out_at}
          helper={nextDay ? t("attCorrectionNextDay") : undefined}
          testID="att-correction-out"
        />
      ) : null}
      <TextField
        label={addRecord ? t("attRecordReason") : t("attCorrectionReason")}
        value={reason}
        onChangeText={setReason}
        multiline
        maxLength={addRecord ? NOTE_LIMIT : 500}
        helper={t("attCorrectionReasonHelp")}
        error={fields.reason ?? fields.note}
        testID="att-correction-reason"
      />

      {failure && !failure.ok && Object.keys(fieldErrors(failure)).length === 0 ? (
        <ErrorText testID="att-correction-error">{errorText(failure)}</ErrorText>
      ) : null}
      <View style={styles.actions}>
        <Button
          label={addRecord ? t("attRecordSend") : t("attCorrectionSend")}
          busy={busy}
          onPress={() => void send()}
          testID="att-correction-send"
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({ actions: { gap: space.md } });
