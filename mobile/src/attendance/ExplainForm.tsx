/** Explain a very late arrival or an early leave of one's own day. The line manager decides; an
 * accepted explanation means the day is not reduced. */
import { attendanceMyExplanationsCreate } from "@orgflow/api-client";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { call, errorText, fieldErrors, type Outcome } from "../admin/api";
import { flash } from "../admin/flash";
import type { UploadedFile } from "../files";
import { AttachmentField } from "../leave/Attachments";
import { t } from "../strings";
import { space } from "../theme";
import { Button, ErrorText, Screen, TextField, Txt } from "../ui";
import { kindLabel, longDate } from "./model";

export const EXPLANATION_PURPOSE = "attendance.explanation_attachment";

export function ExplainForm() {
  const params = useLocalSearchParams<{ date?: string; kind?: string; by?: string }>();
  const date = params.date ?? "";
  const kind = params.kind ?? "very_late";
  const [reason, setReason] = useState("");
  const [file, setFile] = useState<UploadedFile | null>(null);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const [local, setLocal] = useState<Record<string, string>>({});
  const fields = { ...fieldErrors(failure), ...local };

  async function send() {
    if (!reason.trim()) {
      setLocal({ reason: t("attExplainReasonRequired") });
      return;
    }
    setLocal({});
    setFailure(null);
    setBusy(true);
    const result = await call(
      attendanceMyExplanationsCreate({
        body: {
          work_date: date,
          kind,
          reason: reason.trim(),
          ...(file ? { attachment_file_id: file.id } : {}),
        },
      }),
    );
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    flash(t("attExplainSent"));
    router.back();
  }

  return (
    <Screen testID="att-explain-form">
      <Txt variant="sectionTitle" testID="att-explain-title">
        {t("attExplainTitle", { kind: kindLabel(kind), date: date ? longDate(date) : "" })}
      </Txt>
      <Txt variant="secondary" tone="secondary">
        {t("attExplainHint")}
      </Txt>
      {params.by ? (
        <Txt variant="secondary" tone="secondary">
          {t("attExplainBy", { date: longDate(params.by) })}
        </Txt>
      ) : null}
      <TextField
        label={t("attExplainReason")}
        value={reason}
        onChangeText={setReason}
        multiline
        maxLength={500}
        error={fields.reason}
        testID="att-explain-reason"
      />
      <AttachmentField
        required={false}
        purpose={EXPLANATION_PURPOSE}
        optionalLabel={t("attExplainFile")}
        value={file}
        onChange={setFile}
        onBusy={setUploading}
        error={fields.attachment_file_id}
      />
      {failure && !failure.ok && Object.keys(fieldErrors(failure)).length === 0 ? (
        <ErrorText testID="att-explain-error">{errorText(failure)}</ErrorText>
      ) : null}
      <View style={styles.actions}>
        <Button
          label={t("attExplainSend")}
          busy={busy || uploading}
          onPress={() => void send()}
          testID="att-explain-send"
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({ actions: { gap: space.md } });
