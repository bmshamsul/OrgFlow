/** Request leave: the type, the dates and, for a type that allows it, a half day. The server counts
 * the working days (weekly off days and holidays are left out) and says what the balance would be;
 * the form shows that live and submits only when the server says the request is possible. */
import {
  leaveMyApplicationsCreate,
  leaveMyApplicationsGet,
  leaveMyApplicationsResubmit,
  leaveMyPreview,
  leaveTypesList,
  type LeaveType,
} from "@orgflow/api-client";
import { CalendarCheck } from "lucide-react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";

import { call, errorText, fieldErrors, useLoad, type Outcome } from "../admin/api";
import { flash } from "../admin/flash";
import { t, type MessageKey } from "../strings";
import { space } from "../theme";
import {
  Button,
  DateField,
  EmptyState,
  ErrorText,
  Notice,
  Picker,
  PickerField,
  Screen,
  Skeleton,
  SwitchRow,
  TextField,
  Txt,
  type PickerOption,
} from "../ui";
import { AttachmentField } from "./Attachments";
import { daysText, num, type Application } from "./common";
import type { UploadedFile } from "../files";

type Preview = {
  days: string;
  ok: boolean;
  years: { year: number; balance_before: string; balance_after: string }[];
  problems: { field: string; code: string; message: string }[];
  /** Top management does not ask: the leave is recorded and the team is told. */
  notice_only?: boolean;
};

const problemText = (p: { code: string; message: string }): string => {
  const key = `leave.problem.${p.code}` as MessageKey;
  const text = t(key);
  return text === key ? p.message : text;
};

export function RequestLeave() {
  const types = useLoad(() => call(leaveTypesList()), "types");
  // "Apply again" (BR-65): the rejected application is where the new one starts.
  const { again } = useLocalSearchParams<{ again?: string }>();
  const previous = useLoad<Application>(
    () => call(leaveMyApplicationsGet({ path: { application_id: again ?? "" } })) as never,
    `again-${again ?? ""}`,
    Boolean(again),
  );
  const [typeId, setTypeId] = useState("");
  const [picking, setPicking] = useState(false);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [half, setHalf] = useState(false);
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<{ key: string; value: Preview | null } | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [file, setFile] = useState<UploadedFile | null>(null);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);

  const active = useMemo(() => (types.data ?? []).filter((x) => x.is_active), [types.data]);
  const type: LeaveType | undefined = active.find((x) => x.id === typeId);
  const options = useMemo<PickerOption[]>(
    () => active.map((x) => ({ key: x.id, label: x.name, detail: x.code })),
    [active],
  );
  const needsFile = Boolean(type?.requires_attachment);
  const key = `${typeId}|${start}|${end}|${half}`;
  const ready = Boolean(type && start && end && end >= start);

  useEffect(() => {
    if (!ready) return undefined;
    let live = true;
    const timer = setTimeout(() => {
      void call(
        leaveMyPreview({
          body: { leave_type_id: typeId, start_date: start, end_date: end, half_day: half },
        }),
      ).then((r) => {
        if (!live) return;
        setPreviewFailed(!r.ok);
        setPreview({ key, value: r.ok ? (r.data as unknown as Preview) : null });
      });
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [ready, key, typeId, start, end, half]);

  const [prefilled, setPrefilled] = useState(false);
  const old = previous.data;
  if (old && !prefilled) {
    // Adopted once, while rendering, the moment the rejected application arrives.
    setPrefilled(true);
    setTypeId(old.leave_type.id);
    setStart(old.start_date);
    setEnd(old.end_date);
    setHalf(old.half_day);
    setReason(old.reason);
  }

  const current = preview?.key === key ? preview.value : null;
  const checking = ready && preview?.key !== key && !previewFailed;
  const fields = fieldErrors(failure);

  async function submit() {
    setBusy(true);
    setFailure(null);
    const body = {
      leave_type_id: typeId,
      start_date: start,
      end_date: end,
      half_day: half,
      reason: reason.trim(),
      attachment_file_id: file?.id ?? null,
    };
    const result = await call(
      again
        ? leaveMyApplicationsResubmit({ path: { application_id: again }, body })
        : leaveMyApplicationsCreate({ body }),
    );
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    flash(t(current?.notice_only ? "leaveNoticeRecorded" : "leaveSubmitted"));
    router.replace("/leave");
  }

  if (!types.data || (again && previous.loading))
    return (
      <Screen testID="leave-form">
        {types.failed ? <ErrorText>{t("loadFailed")}</ErrorText> : <Skeleton height={120} />}
      </Screen>
    );
  if (again && (previous.failed || previous.data?.can_resubmit !== true))
    return (
      <Screen testID="leave-form">
        <EmptyState
          icon={CalendarCheck}
          title={t("leaveApplyAgainUnavailable")}
          testID="leave-again-unavailable"
        />
      </Screen>
    );
  if (active.length === 0)
    return (
      <Screen testID="leave-form">
        <EmptyState icon={CalendarCheck} title={t("leaveNoTypes")} testID="leave-no-types" />
      </Screen>
    );

  return (
    <Screen testID="leave-form">
      {again ? <Notice testID="leave-again-note">{t("leaveApplyAgainNote")}</Notice> : null}
      <PickerField
        label={t("leaveType")}
        value={type?.name}
        placeholder={t("leaveTypeChoose")}
        onPress={() => setPicking(true)}
        error={fields.leave_type_id}
        testID="leave-type"
      />
      <Picker
        visible={picking}
        title={t("leaveType")}
        options={options}
        selected={typeId || null}
        onClose={() => setPicking(false)}
        onSelect={(k) => {
          setPicking(false);
          if (!k) return;
          setTypeId(k);
          if (!active.find((x) => x.id === k)?.allows_half_day) setHalf(false);
        }}
        testID="leave-type-picker"
      />
      <DateField
        label={t("leaveStart")}
        value={start}
        onChange={(v) => {
          setStart(v);
          if (!end || end < v || half) setEnd(v);
        }}
        error={fields.start_date}
        testID="leave-start"
      />
      <DateField
        label={t("leaveEnd")}
        value={end}
        onChange={setEnd}
        error={fields.end_date}
        testID="leave-end"
      />
      {type?.allows_half_day ? (
        <SwitchRow
          label={t("leaveHalfDay")}
          help={t("leaveHalfDayHelp")}
          value={half}
          onChange={(v) => {
            setHalf(v);
            if (v && start) setEnd(start);
          }}
          testID="leave-half"
        />
      ) : null}
      <TextField
        label={t("leaveReason")}
        helper={t("leaveReasonHelp")}
        value={reason}
        onChangeText={setReason}
        multiline
        error={fields.reason}
        testID="leave-reason"
      />

      <AttachmentField
        required={needsFile}
        value={file}
        onChange={setFile}
        onBusy={setUploading}
        error={fields.attachment_file_id}
      />

      <View style={styles.preview} accessibilityLiveRegion="polite" testID="leave-preview">
        {!ready ? (
          <Txt variant="secondary" tone="muted">
            {t("leaveFieldHint")}
          </Txt>
        ) : checking ? (
          <Txt variant="secondary" tone="muted">
            {t("leavePreviewChecking")}
          </Txt>
        ) : previewFailed || !current ? (
          <ErrorText testID="leave-preview-failed">{t("leavePreviewFailed")}</ErrorText>
        ) : (
          <>
            <Txt variant="cardTitle" testID="leave-preview-days">
              {`${t("leavePreviewDays")}: ${daysText(current.days)}`}
            </Txt>
            {current.years.map((y) => (
              <Txt
                key={y.year}
                variant="secondary"
                tone="secondary"
                testID={`leave-preview-${y.year}`}
              >
                {t("leavePreviewBalance", {
                  year: y.year,
                  before: num(y.balance_before),
                  after: num(y.balance_after),
                })}
              </Txt>
            ))}
            {current.problems.map((p, i) => (
              <ErrorText key={i} testID={`leave-problem-${p.code}`}>
                {problemText(p)}
              </ErrorText>
            ))}
          </>
        )}
      </View>

      {current?.notice_only ? (
        <Notice testID="leave-notice-note">{t("leaveNoticeNote")}</Notice>
      ) : null}

      {failure && !failure.ok && Object.keys(fields).length === 0 ? (
        <ErrorText>{errorText(failure)}</ErrorText>
      ) : null}
      <Button
        label={current?.notice_only ? t("leaveNoticeSubmit") : t("leaveSubmit")}
        busy={busy}
        disabled={!current?.ok || (needsFile && !file) || uploading}
        onPress={() => void submit()}
        testID="leave-submit"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({ preview: { gap: space.xs } });
