/** Document types (hr.field.manage): the kinds of document kept in an employee's file. A private
 * type is visible only to people with hr.document_private.view; a type with documents is made
 * inactive instead of deleted. */
import {
  hrDocumentTypesCreate,
  hrDocumentTypesDelete,
  hrDocumentTypesUpdate,
} from "@orgflow/api-client";
import { FileText, Lock, Plus } from "lucide-react-native";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { errorText, fieldErrors, useLoad, type Outcome } from "../admin/api";
import { FormSheet } from "../admin/QuickCreate";
import { t } from "../strings";
import { space } from "../theme";
import {
  Button,
  Chip,
  ConfirmDialog,
  EmptyState,
  ErrorText,
  Fab,
  ListGroup,
  ListRow,
  Screen,
  SectionCard,
  SkeletonRows,
  Snackbar,
  StatusPill,
  SwitchRow,
  TextField,
} from "../ui";
import { hrCall, loadDocumentTypes } from "./api";
import type { DocumentType } from "./model";

export function DocumentTypeSettings() {
  const loaded = useLoad(() => loadDocumentTypes(true), "document-types");
  const [editing, setEditing] = useState<DocumentType | "new" | null>(null);
  const [message, setMessage] = useState("");
  return (
    <Screen
      testID="hr-document-types"
      overlay={
        <>
          <Fab
            label={t("hrAddDocumentType")}
            icon={Plus}
            onPress={() => setEditing("new")}
            testID="hr-add-document-type"
          />
          <Snackbar message={message} onDismiss={() => setMessage("")} />
        </>
      }
    >
      <SectionCard padded={false}>
        {!loaded.data ? (
          loaded.failed ? (
            <View style={styles.pad}>
              <ErrorText testID="hr-types-error">{t("loadFailed")}</ErrorText>
              <Button label={t("retry")} kind="outlined" onPress={loaded.reload} />
            </View>
          ) : (
            <SkeletonRows count={3} />
          )
        ) : loaded.data.length === 0 ? (
          <EmptyState icon={FileText} title={t("hrNoDocumentTypes")} testID="hr-types-empty" />
        ) : (
          <ListGroup>
            {loaded.data.map((x) => (
              <ListRow
                key={x.id}
                icon={FileText}
                title={x.name}
                subtitle={
                  [
                    x.requires_expiry ? t("hrRequiresExpiry") : "",
                    x.required ? t("hrReqTypeRequired") : "",
                  ]
                    .filter(Boolean)
                    .join(" · ") || undefined
                }
                trailing={
                  <View style={styles.chips}>
                    {x.private ? <Chip icon={Lock} label={t("hrPrivate")} /> : null}
                    {x.is_active ? null : <StatusPill label={t("inactive")} tone="neutral" />}
                  </View>
                }
                onPress={() => setEditing(x)}
                testID={`hr-document-type-${x.id}`}
              />
            ))}
          </ListGroup>
        )}
      </SectionCard>
      <TypeSheet
        key={editing === "new" ? "new" : (editing?.id ?? "closed")}
        visible={editing !== null}
        type={editing === "new" ? null : editing}
        onClose={() => setEditing(null)}
        onSaved={(text) => {
          setEditing(null);
          setMessage(text);
          loaded.reload();
        }}
      />
    </Screen>
  );
}

function TypeSheet({
  visible,
  type,
  onClose,
  onSaved,
}: {
  visible: boolean;
  type: DocumentType | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [name, setName] = useState(type?.name ?? "");
  const [isPrivate, setPrivate] = useState(type?.private ?? false);
  const [expiry, setExpiry] = useState(type?.requires_expiry ?? false);
  const [required, setRequired] = useState(type?.required ?? false);
  const [active, setActive] = useState(type?.is_active ?? true);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [removeError, setRemoveError] = useState("");
  const fields = fieldErrors(failure);

  async function save() {
    if (!name.trim()) {
      setProblem(t("hrDocumentTypeNameRequired"));
      return;
    }
    setProblem("");
    setBusy(true);
    setFailure(null);
    const body = {
      name: name.trim(),
      private: isPrivate,
      requires_expiry: expiry,
      required,
      ...(type ? { is_active: active } : {}),
    };
    const result = type
      ? await hrCall<unknown>(hrDocumentTypesUpdate({ path: { type_id: type.id }, body }))
      : await hrCall<unknown>(hrDocumentTypesCreate({ body }));
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    onSaved(type ? t("hrDocumentTypeSaved") : t("hrDocumentTypeAdded"));
  }

  async function remove() {
    if (!type) return;
    setBusy(true);
    setRemoveError("");
    const result = await hrCall<unknown>(hrDocumentTypesDelete({ path: { type_id: type.id } }));
    setBusy(false);
    if (!result.ok) {
      setRemoveError(errorText(result));
      return;
    }
    setConfirm(false);
    onSaved(t("hrDocumentTypeDeleted"));
  }

  return (
    <FormSheet
      visible={visible}
      title={type ? t("hrEditDocumentType") : t("hrAddDocumentType")}
      onClose={onClose}
      testID="hr-type-sheet"
    >
      <TextField
        label={t("name")}
        value={name}
        onChangeText={setName}
        error={problem || fields.name}
        testID="hr-type-name"
      />
      <SwitchRow
        label={t("hrPrivateType")}
        help={t("hrPrivateTypeHelp")}
        value={isPrivate}
        onChange={setPrivate}
        testID="hr-type-private"
      />
      <SwitchRow
        label={t("hrRequiresExpiryLabel")}
        help={t("hrRequiresExpiryHelp")}
        value={expiry}
        onChange={setExpiry}
        testID="hr-type-expiry"
      />
      <SwitchRow
        label={t("hrReqTypeRequired")}
        help={t("hrReqTypeRequiredHelp")}
        value={required}
        onChange={setRequired}
        testID="hr-type-required"
      />
      {type ? (
        <SwitchRow
          label={t("hrTypeActive")}
          help={t("hrTypeActiveHelp")}
          value={active}
          onChange={setActive}
          testID="hr-type-active"
        />
      ) : null}
      {failure && !failure.ok && Object.keys(fields).length === 0 ? (
        <ErrorText testID="hr-type-error">{errorText(failure)}</ErrorText>
      ) : null}
      <View style={styles.actions}>
        {type ? (
          <Button
            label={t("delete")}
            kind="danger"
            fullWidth={false}
            onPress={() => {
              setRemoveError("");
              setConfirm(true);
            }}
            testID="hr-type-delete"
          />
        ) : null}
        <Button
          label={t("cancel")}
          kind="text"
          fullWidth={false}
          onPress={onClose}
          testID="hr-type-cancel"
        />
        <Button
          label={t("save")}
          fullWidth={false}
          busy={busy}
          onPress={() => void save()}
          testID="hr-type-save"
        />
      </View>
      <ConfirmDialog
        visible={confirm}
        danger
        title={t("hrDeleteDocumentTypeTitle", { name: type?.name ?? "" })}
        body={t("hrDeleteDocumentTypeBody")}
        confirmLabel={t("delete")}
        busy={busy}
        error={removeError}
        onCancel={() => setConfirm(false)}
        onConfirm={() => void remove()}
        testID="hr-delete-type"
      />
    </FormSheet>
  );
}

const styles = StyleSheet.create({
  pad: { padding: space.lg, gap: space.md },
  chips: { flexDirection: "row", gap: space.xs, alignItems: "center" },
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: space.sm },
});
