/** Attachment pieces of the leave screens: the file field of the request form, and a row that
 * downloads an attachment and opens it. */
import { Download, Paperclip, X } from "lucide-react-native";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import {
  canShowHere,
  limitText,
  openAttachment,
  pickAttachment,
  sizeText,
  uploadAttachment,
  type FileInfo,
  type PickedFile,
  type UploadedFile,
  uploadLimit,
} from "../files";
import { errorText, fieldErrors } from "../admin/api";
import { useSession, useSessionManager } from "../SessionContext";
import { t } from "../strings";
import { space } from "../theme";
import { FileViewerModal } from "../viewer/FileViewerModal";
import { Button, ErrorText, ListRow, Txt } from "../ui";

export const LEAVE_PURPOSE = "leave.attachment";

/** Choose, upload, show, remove. The uploaded file's ID goes into the application. */
export function AttachmentField({
  required,
  value,
  onChange,
  error,
  onBusy,
  purpose = LEAVE_PURPOSE,
  optionalLabel,
}: {
  required: boolean;
  /** The files purpose the upload is for (default: a leave attachment). */
  purpose?: string;
  /** Replaces "Attachment (optional)" for another use. */
  optionalLabel?: string;
  value: UploadedFile | null;
  onChange: (file: UploadedFile | null) => void;
  /** Server error on the field (for example from submitting the application). */
  error?: string;
  /** Tells the form while an upload is running, so it cannot be submitted half way. */
  onBusy?: (busy: boolean) => void;
}) {
  const session = useSessionManager();
  const { me } = useSession();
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
    const result = await uploadAttachment(session, picked, purpose);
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
      <Txt variant="cardTitle">
        {required ? t("attachmentRequired") : (optionalLabel ?? t("attachmentOptional"))}
      </Txt>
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
        {t("attachmentHint", { size: limitText(uploadLimit(me)) })}
      </Txt>
      {shown ? <ErrorText testID="leave-attachment-error">{shown}</ErrorText> : null}
    </View>
  );
}

/** An attachment of a record. An image opens inside the app; another type that the person may
 * download is fetched and handed to the system sheet; a file the person may not download and the
 * phone cannot show says so. */
export function AttachmentRow({ file }: { file: FileInfo }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [viewing, setViewing] = useState(false);
  const canDownload = file.can_download ?? true;
  const inApp = canShowHere(file);
  const note = !inApp && !canDownload;
  return (
    <>
      <ListRow
        icon={busy || note ? undefined : inApp ? Paperclip : Download}
        title={file.name}
        subtitle={
          note
            ? file.previewable
              ? t("viewerNoCopyOnPhone")
              : t("viewerNoCopy")
            : [sizeText(file.size), !inApp && file.previewable ? t("viewerOpensElsewhere") : ""]
                .filter(Boolean)
                .join(" · ")
        }
        onPress={
          busy || note
            ? undefined
            : inApp
              ? () => setViewing(true)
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
      {viewing ? (
        <FileViewerModal
          file={file}
          source={{ kind: "file" }}
          watermark={null}
          canDownload={canDownload}
          onClose={() => setViewing(false)}
        />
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
