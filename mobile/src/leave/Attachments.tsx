/** Attachment pieces of the leave screens: the file field of the request form, and a row that
 * downloads an attachment and opens it. */
import { Download, Paperclip, X } from "lucide-react-native";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import {
  openAttachment,
  pickAttachment,
  sizeText,
  uploadAttachment,
  type PickedFile,
  type UploadedFile,
} from "../files";
import { errorText, fieldErrors } from "../admin/api";
import { useSessionManager } from "../SessionContext";
import { t } from "../strings";
import { space } from "../theme";
import { Button, ErrorText, ListRow, Txt } from "../ui";

export const LEAVE_PURPOSE = "leave.attachment";

/** Choose, upload, show, remove. The uploaded file's ID goes into the application. */
export function AttachmentField({
  required,
  value,
  onChange,
  error,
  onBusy,
}: {
  required: boolean;
  value: UploadedFile | null;
  onChange: (file: UploadedFile | null) => void;
  /** Server error on the field (for example from submitting the application). */
  error?: string;
  /** Tells the form while an upload is running, so it cannot be submitted half way. */
  onBusy?: (busy: boolean) => void;
}) {
  const session = useSessionManager();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  async function choose() {
    setProblem("");
    let picked: PickedFile | null;
    try {
      picked = await pickAttachment();
    } catch {
      setProblem(t("attachmentPickFailed"));
      return;
    }
    if (!picked) return;
    setBusy(true);
    onBusy?.(true);
    const result = await uploadAttachment(session, picked, LEAVE_PURPOSE);
    setBusy(false);
    onBusy?.(false);
    if (!result.ok) {
      setProblem(fieldErrors(result).file ?? errorText(result));
      return;
    }
    onChange({ id: result.data.id, name: result.data.name, size: result.data.size });
  }

  const shown = problem || error;
  return (
    <View style={styles.field} testID="leave-attachment">
      <Txt variant="cardTitle">{required ? t("attachmentRequired") : t("attachmentOptional")}</Txt>
      {value ? (
        <View style={styles.row}>
          <Paperclip size={18} strokeWidth={1.75} color="#6b7280" />
          <View style={styles.name}>
            <Txt variant="body" testID="leave-attachment-name">
              {value.name}
            </Txt>
            <Txt variant="secondary" tone="muted" testID="leave-attachment-size">
              {sizeText(value.size)}
            </Txt>
          </View>
          <Button
            label={t("attachmentRemove")}
            kind="outlined"
            icon={X}
            onPress={() => {
              setProblem("");
              onChange(null);
            }}
            testID="leave-attachment-remove"
          />
        </View>
      ) : (
        <Button
          label={busy ? t("attachmentUploading") : t("attachmentChoose")}
          kind="outlined"
          icon={Paperclip}
          busy={busy}
          onPress={() => void choose()}
          testID="leave-attachment-choose"
        />
      )}
      <Txt variant="secondary" tone="muted">
        {t("attachmentHint")}
      </Txt>
      {shown ? <ErrorText testID="leave-attachment-error">{shown}</ErrorText> : null}
    </View>
  );
}

/** A downloadable attachment: pressing it fetches the file and opens the system sheet. */
export function AttachmentRow({ file }: { file: { id: string; name: string; size: number } }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <>
      <ListRow
        icon={busy ? undefined : Download}
        title={file.name}
        subtitle={sizeText(file.size)}
        onPress={
          busy
            ? undefined
            : () => {
                setFailed(false);
                setBusy(true);
                void openAttachment(file).then((result) => {
                  setBusy(false);
                  setFailed(result !== "opened");
                });
              }
        }
        chevron={false}
        trailing={busy ? <Txt variant="secondary">{t("attachmentOpening")}</Txt> : undefined}
        testID={`attachment-${file.id}`}
      />
      {failed ? (
        <View style={styles.error}>
          <ErrorText testID={`attachment-${file.id}-error`}>{t("attachmentOpenFailed")}</ErrorText>
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  field: { gap: space.sm },
  row: { flexDirection: "row", alignItems: "center", gap: space.md },
  name: { flex: 1 },
  error: { paddingHorizontal: space.lg, paddingBottom: space.sm },
});
