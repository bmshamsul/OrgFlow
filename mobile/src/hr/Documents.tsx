/** Documents of an employee (or of the signed-in person): list, open the file, and with
 * hr.document.manage add, change and remove. The file is uploaded first (purpose hr.document) and
 * then attached to the new document. Private document types carry a lock; the server leaves them
 * out for people without hr.document_private.view. */
import {
  hrDocumentsDelete,
  hrDocumentsUpdate,
  hrEmployeeDocumentsCreate,
} from "@orgflow/api-client";
import { FileText, Lock, Plus } from "lucide-react-native";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { errorText, fieldErrors, useLoad, type Outcome } from "../admin/api";
import { useFeed } from "../admin/paging";
import { FormSheet } from "../admin/QuickCreate";
import { canShowHere, openAttachment } from "../files";
import { FileViewerModal } from "../viewer/FileViewerModal";
import { longDay } from "../format";
import { t } from "../strings";
import { space } from "../theme";
import {
  Button,
  Chip,
  ConfirmDialog,
  DateField,
  EmptyState,
  ErrorText,
  ListGroup,
  ListRow,
  Picker,
  PickerField,
  SectionCard,
  SkeletonRows,
  StatusPill,
  TextField,
} from "../ui";
import { FileInput, HR_DOCUMENT_PURPOSE } from "./FileInput";
import { PAGE_SIZE, hrCall, loadDocumentTypes, loadDocuments } from "./api";
import type { DocumentType, FileRef, HrDocument } from "./model";

export function HrDocuments({
  employeeId,
  canManage,
  notify,
}: {
  employeeId: string | null;
  canManage: boolean;
  notify: (message: string) => void;
}) {
  const feed = useFeed<HrDocument, number>(async (page) => {
    const number = page ?? 1;
    const result = await loadDocuments(employeeId, number);
    if (!result.ok) return result;
    const next = number * PAGE_SIZE < result.data.count ? number + 1 : null;
    return { ok: true, data: { rows: result.data.results, next, count: result.data.count } };
  }, employeeId ?? "me");
  const types = useLoad(() => loadDocumentTypes(), "document-types", canManage);
  const [form, setForm] = useState<HrDocument | "new" | null>(null);
  const [removing, setRemoving] = useState<HrDocument | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);
  const [removeError, setRemoveError] = useState("");
  const [openFailed, setOpenFailed] = useState("");
  const [viewing, setViewing] = useState<FileRef | null>(null);

  async function open(doc: HrDocument) {
    if (!doc.file) return;
    setOpenFailed("");
    if (canShowHere(doc.file)) {
      setViewing(doc.file);
      return;
    }
    if (doc.file.can_download === false) {
      setOpenFailed(doc.id);
      return;
    }
    const result = await openAttachment({ id: doc.file.id, name: doc.file.name });
    if (result !== "opened") setOpenFailed(doc.id);
  }

  async function remove() {
    if (!removing) return;
    setRemoveBusy(true);
    setRemoveError("");
    const result = await hrCall<unknown>(hrDocumentsDelete({ path: { document_id: removing.id } }));
    setRemoveBusy(false);
    if (!result.ok) {
      setRemoveError(errorText(result));
      return;
    }
    setRemoving(null);
    notify(t("hrDocumentRemoved"));
    feed.reload();
  }

  return (
    <View style={styles.stack} testID="hr-documents">
      {viewing ? (
        <FileViewerModal
          file={viewing}
          source={{ kind: "file" }}
          watermark={null}
          canDownload={viewing.can_download ?? true}
          onClose={() => setViewing(null)}
        />
      ) : null}
      {canManage && employeeId ? (
        <Button
          label={t("hrAddDocument")}
          icon={Plus}
          kind="tonal"
          onPress={() => setForm("new")}
          testID="hr-add-document"
        />
      ) : null}
      <SectionCard padded={false}>
        {feed.loading ? (
          <SkeletonRows count={3} />
        ) : feed.failed ? (
          <View style={styles.pad}>
            <ErrorText testID="hr-documents-error">{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={feed.reload} />
          </View>
        ) : feed.rows.length === 0 ? (
          <EmptyState icon={FileText} title={t("hrNoDocuments")} testID="hr-documents-empty" />
        ) : (
          <ListGroup>
            {feed.rows.map((doc) => (
              <View key={doc.id} testID={`hr-document-${doc.id}`}>
                <ListRow
                  icon={FileText}
                  title={doc.title}
                  subtitle={[
                    doc.document_type.name,
                    doc.expires_on ? t("hrExpires", { date: longDay(doc.expires_on) ?? "" }) : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  trailing={
                    <View style={styles.chips}>
                      {doc.document_type.private ? (
                        <Chip icon={Lock} label={t("hrPrivate")} />
                      ) : null}
                      {doc.expired ? <StatusPill label={t("hrExpired")} tone="warning" /> : null}
                    </View>
                  }
                  chevron={false}
                  onPress={doc.file ? () => void open(doc) : undefined}
                  testID={`hr-document-open-${doc.id}`}
                />
                {openFailed === doc.id ? (
                  <View style={styles.inline}>
                    <ErrorText testID={`hr-document-open-error-${doc.id}`}>
                      {t("attachmentOpenFailed")}
                    </ErrorText>
                  </View>
                ) : null}
                {canManage && employeeId ? (
                  <View style={styles.rowActions}>
                    <Button
                      label={t("edit")}
                      kind="text"
                      fullWidth={false}
                      onPress={() => setForm(doc)}
                      testID={`hr-document-edit-${doc.id}`}
                    />
                    <Button
                      label={t("hrRemove")}
                      kind="danger"
                      fullWidth={false}
                      onPress={() => {
                        setRemoveError("");
                        setRemoving(doc);
                      }}
                      testID={`hr-document-remove-${doc.id}`}
                    />
                  </View>
                ) : null}
              </View>
            ))}
          </ListGroup>
        )}
      </SectionCard>
      {feed.hasMore ? (
        <Button
          label={t("loadMore")}
          kind="outlined"
          busy={feed.loadingMore}
          onPress={feed.more}
          testID="hr-documents-more"
        />
      ) : null}

      {employeeId ? (
        <DocumentSheet
          key={form === "new" ? "new" : (form?.id ?? "closed")}
          employeeId={employeeId}
          visible={form !== null}
          document={form === "new" ? null : form}
          types={(types.data ?? []).filter((x) => x.is_active)}
          onClose={() => setForm(null)}
          onSaved={() => {
            const creating = form === "new";
            setForm(null);
            notify(creating ? t("hrDocumentAdded") : t("hrDocumentSaved"));
            feed.reload();
          }}
        />
      ) : null}

      <ConfirmDialog
        visible={removing !== null}
        danger
        title={t("hrRemoveDocumentTitle", { title: removing?.title ?? "" })}
        body={t("hrRemoveDocumentBody")}
        confirmLabel={t("hrRemove")}
        busy={removeBusy}
        error={removeError}
        onCancel={() => setRemoving(null)}
        onConfirm={() => void remove()}
        testID="hr-remove-document"
      />
    </View>
  );
}

export function DocumentSheet({
  employeeId,
  visible,
  document,
  types,
  initialTypeId = "",
  onClose,
  onSaved,
}: {
  employeeId: string;
  visible: boolean;
  /** The type to start with (an onboarding task names it). */
  initialTypeId?: string;
  /** The document being changed; null adds a new one. */
  document: HrDocument | null;
  types: DocumentType[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [typeId, setTypeId] = useState(document?.document_type.id ?? initialTypeId);
  const [title, setTitle] = useState(document?.title ?? "");
  const [file, setFile] = useState<{ id: string; name: string; size: number } | null>(null);
  const [issued, setIssued] = useState(document?.issued_on ?? "");
  const [expires, setExpires] = useState(document?.expires_on ?? "");
  const [pick, setPick] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const [problem, setProblem] = useState<Record<string, string>>({});
  const fields = fieldErrors(failure);
  const msg = (name: string) => problem[name] ?? fields[name];
  const type = types.find((x) => x.id === typeId);

  async function save() {
    const issues: Record<string, string> = {};
    if (!document && !typeId) issues.document_type_id = t("hrDocumentTypeRequired");
    if (!title.trim()) issues.title = t("hrDocumentTitleRequired");
    if (!document && !file) issues.file_id = t("hrDocumentFileRequired");
    if (type?.requires_expiry && !expires) issues.expires_on = t("hrDocumentExpiryRequired");
    setProblem(issues);
    if (Object.keys(issues).length) return;
    setBusy(true);
    setFailure(null);
    const dates = { issued_on: issued || null, expires_on: expires || null };
    const result = document
      ? await hrCall<unknown>(
          hrDocumentsUpdate({
            path: { document_id: document.id },
            body: { title: title.trim(), ...dates },
          }),
        )
      : await hrCall<unknown>(
          hrEmployeeDocumentsCreate({
            path: { employee_id: employeeId },
            body: {
              document_type_id: typeId,
              title: title.trim(),
              file_id: file?.id,
              ...dates,
            },
          }),
        );
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    onSaved();
  }

  return (
    <FormSheet
      visible={visible}
      title={document ? t("hrEditDocument") : t("hrAddDocument")}
      onClose={onClose}
      testID="hr-document-sheet"
    >
      {document ? null : (
        <PickerField
          label={t("hrDocumentType")}
          value={type?.name}
          placeholder={t("choose")}
          onPress={() => setPick(true)}
          error={msg("document_type_id")}
          testID="hr-doc-type"
        />
      )}
      <TextField
        label={t("hrDocumentTitle")}
        value={title}
        onChangeText={setTitle}
        error={msg("title")}
        testID="hr-doc-title"
      />
      {document ? null : (
        <FileInput
          label={t("hrDocumentFile")}
          purpose={HR_DOCUMENT_PURPOSE}
          value={file}
          onChange={setFile}
          onBusy={setUploading}
          error={msg("file_id")}
          testID="hr-doc-file"
        />
      )}
      <DateField
        label={t("hrIssuedOn")}
        value={issued}
        onChange={setIssued}
        error={msg("issued_on")}
        testID="hr-doc-issued"
      />
      <DateField
        label={
          type?.requires_expiry ? `${t("hrExpiresOn")} ${t("hrRequiredMark")}` : t("hrExpiresOn")
        }
        value={expires}
        onChange={setExpires}
        error={msg("expires_on")}
        testID="hr-doc-expires"
      />
      {failure && !failure.ok && Object.keys(fields).length === 0 ? (
        <ErrorText testID="hr-doc-error">{errorText(failure)}</ErrorText>
      ) : null}
      <View style={styles.sheetActions}>
        <Button
          label={t("cancel")}
          kind="text"
          fullWidth={false}
          onPress={onClose}
          testID="hr-doc-cancel"
        />
        <Button
          label={t("save")}
          fullWidth={false}
          busy={busy}
          disabled={uploading}
          onPress={() => void save()}
          testID="hr-doc-save"
        />
      </View>
      <Picker
        visible={pick}
        title={t("hrDocumentType")}
        options={types.map((x) => ({
          key: x.id,
          label: x.name,
          detail: x.private ? t("hrPrivate") : undefined,
        }))}
        selected={typeId || null}
        onClose={() => setPick(false)}
        onSelect={(key) => {
          setPick(false);
          setTypeId(key ?? "");
        }}
        testID="hr-doc-type-picker"
      />
    </FormSheet>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.lg },
  pad: { padding: space.lg, gap: space.md },
  chips: { flexDirection: "row", gap: space.xs, alignItems: "center" },
  inline: { paddingHorizontal: space.lg, paddingBottom: space.sm },
  rowActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingBottom: space.sm,
  },
  sheetActions: { flexDirection: "row", justifyContent: "flex-end", gap: space.sm },
});
