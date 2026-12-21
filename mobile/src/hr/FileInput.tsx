/** Choose a file with the system chooser, upload it with a purpose and hand back the stored file.
 * Used for HR document files and for file-type profile fields. */
import { Paperclip, X } from "lucide-react-native";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { errorText, fieldErrors } from "../admin/api";
import {
  pickAttachment,
  sizeText,
  uploadAttachment,
  type PickedFile,
  type UploadedFile,
} from "../files";
import { useSessionManager } from "../SessionContext";
import { t } from "../strings";
import { space } from "../theme";
import { Button, ErrorText, Txt, useTheme } from "../ui";

export const HR_DOCUMENT_PURPOSE = "hr.document";
export const HR_FIELD_PURPOSE = "hr.field_file";
/** A document the employee uploads because HR asked for it (no HR permission needed). */
export const HR_REQUEST_PURPOSE = "hr.request_document";

export function FileInput({
  label,
  purpose,
  value,
  onChange,
  error,
  onBusy,
  testID,
}: {
  label: string;
  purpose: string;
  value: { id: string; name: string; size: number } | null;
  onChange: (file: UploadedFile | null) => void;
  error?: string;
  onBusy?: (busy: boolean) => void;
  testID: string;
}) {
  const theme = useTheme();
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
    <View style={styles.field} testID={testID}>
      <Txt variant="label" tone="secondary">
        {label}
      </Txt>
      {value ? (
        <View style={styles.row}>
          <Paperclip size={18} strokeWidth={1.75} color={theme.textMuted} />
          <View style={styles.name}>
            <Txt variant="body" testID={`${testID}-name`}>
              {value.name || t("hrFileAttached")}
            </Txt>
            {value.size ? (
              <Txt variant="secondary" tone="muted">
                {sizeText(value.size)}
              </Txt>
            ) : null}
          </View>
          <Button
            label={t("attachmentRemove")}
            kind="outlined"
            icon={X}
            fullWidth={false}
            onPress={() => {
              setProblem("");
              onChange(null);
            }}
            testID={`${testID}-remove`}
          />
        </View>
      ) : (
        <Button
          label={busy ? t("attachmentUploading") : t("attachmentChoose")}
          kind="outlined"
          icon={Paperclip}
          busy={busy}
          onPress={() => void choose()}
          testID={`${testID}-choose`}
        />
      )}
      {shown ? <ErrorText testID={`${testID}-error`}>{shown}</ErrorText> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: space.sm },
  row: { flexDirection: "row", alignItems: "center", gap: space.md },
  name: { flex: 1 },
});
