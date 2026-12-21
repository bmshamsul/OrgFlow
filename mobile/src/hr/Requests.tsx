/** Requests for profile fields and documents (HR asks, the employee answers) and the computed
 * profile completion. There is no button for "complete": the server derives it. */
import {
  hrEmployeeRequestsCancel,
  hrEmployeeRequestsCreate,
  hrMyDocumentsCreate,
  hrMyValuesUpdate,
} from "@orgflow/api-client";
import { CircleCheck, ClipboardList, FileUp, Send } from "lucide-react-native";
import { useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";

import { errorText, fieldErrors, useLoad, type Outcome } from "../admin/api";
import { useOrganizationCountry } from "../admin/data";
import { FormSheet } from "../admin/QuickCreate";
import { longDay } from "../format";
import { useReferenceData } from "../referenceData";
import { t } from "../strings";
import { space } from "../theme";
import {
  Body,
  Button,
  CheckRow,
  ConfirmDialog,
  DateField,
  EmptyState,
  ErrorText,
  ListGroup,
  ListRow,
  Notice,
  SectionCard,
  SkeletonRows,
  StatusPill,
  TextField,
  Txt,
  useTheme,
} from "../ui";
import { DynamicField } from "./DynamicField";
import { HR_REQUEST_PURPOSE, FileInput } from "./FileInput";
import { hrCall, loadDocumentTypes, loadEmployeeRequests, loadMyRequests } from "./api";
import {
  draftOf,
  openItemCount,
  payloadOf,
  valueErrors,
  type Completion,
  type Draft,
  type FieldDef,
  type Profile,
  type ProfileRequest,
  type RequestItem,
} from "./model";

const kindLabel = (kind: string) =>
  kind === "field"
    ? t("hrReqKindField")
    : kind === "document"
      ? t("hrReqKindDocument")
      : t("hrReqKindCheck");

/** What HR asked of the signed-in person, and how many items are still open. */
export function useMyRequests(enabled = true) {
  const loaded = useLoad(() => loadMyRequests(), "my-requests", enabled);
  return { ...loaded, open: openItemCount(loaded.data) };
}

/** The bar, the verdict and the list of what is missing. */
export function CompletionCard({
  completion,
  canRequest,
  onRequest,
}: {
  completion: Completion;
  canRequest: boolean;
  onRequest: () => void;
}) {
  const gaps = completion.missing.length + completion.hidden;
  return (
    <SectionCard
      title={t("hrReqCompletionTitle")}
      testID="hr-completion"
      action={
        canRequest
          ? { label: t("hrReqRequestButton"), onPress: onRequest, testID: "hr-request-open" }
          : undefined
      }
    >
      <View style={styles.pad}>
        <View style={styles.row}>
          <Txt variant="body" testID="hr-completion-percent">
            {t("hrReqPercent", { percent: completion.percent })}
          </Txt>
          <StatusPill
            label={
              completion.complete
                ? t("hrReqComplete")
                : gaps === 1
                  ? t("hrReqMissingOne")
                  : t("hrReqMissing", { count: gaps })
            }
            tone={completion.complete ? "success" : "warning"}
          />
        </View>
        <Bar percent={completion.percent} />
      </View>
      {completion.missing.length ? (
        <ListGroup>
          {completion.missing.map((item) => (
            <ListRow
              key={`${item.kind}-${item.key}`}
              title={item.label}
              subtitle={[
                kindLabel(item.kind),
                item.requested ? t("hrReqRequested") : "",
                item.who === "employee" ? t("hrReqWhoEmployee") : t("hrReqWhoHr"),
              ]
                .filter(Boolean)
                .join(" · ")}
              testID={`hr-gap-${item.key}`}
            />
          ))}
        </ListGroup>
      ) : null}
      {completion.hidden > 0 ? (
        <View style={styles.pad}>
          <Body tone="secondary">{t("hrReqHidden", { count: completion.hidden })}</Body>
        </View>
      ) : null}
    </SectionCard>
  );
}

function Bar({ percent }: { percent: number }) {
  const theme = useTheme();
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={t("hrReqCompletionTitle")}
      accessibilityValue={{ min: 0, max: 100, now: percent }}
      style={[styles.track, { backgroundColor: theme.border }]}
    >
      <View
        style={[
          styles.fill,
          { width: `${Math.max(0, Math.min(100, percent))}%`, backgroundColor: theme.primary },
        ]}
      />
    </View>
  );
}

// --- HR: asking ---------------------------------------------------------------------------------

export function RequestSheet({
  visible,
  employeeId,
  name,
  profile,
  documentsOn,
  onClose,
  onSent,
}: {
  visible: boolean;
  employeeId: string;
  name: string;
  profile: Profile;
  documentsOn: boolean;
  onClose: () => void;
  onSent: (message: string) => void;
}) {
  const types = useLoad(() => loadDocumentTypes(), "request-doc-types", documentsOn && visible);
  const gaps = profile.completion?.missing ?? [];
  const asked = (kind: string, key: string) =>
    gaps.some((g) => g.kind === kind && g.key === key && g.requested);
  const empty = (value: unknown) =>
    value === null ||
    value === undefined ||
    value === "" ||
    (Array.isArray(value) && value.length === 0);
  const fieldOptions = useMemo(
    () =>
      profile.sections.flatMap((s) =>
        s.fields.filter((f) => f.editable && f.field_type !== "file" && empty(f.value)),
      ),
    [profile.sections],
  );
  const docOptions = (types.data ?? []).filter((x) => x.is_active);
  const [fields, setFields] = useState<Set<string>>(
    () => new Set(gaps.filter((g) => g.kind === "field" && !g.requested).map((g) => g.key)),
  );
  const [docs, setDocs] = useState<Set<string>>(
    () => new Set(gaps.filter((g) => g.kind === "document" && !g.requested).map((g) => g.key)),
  );
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const toggle = (set: Set<string>, setter: (s: Set<string>) => void, key: string, on: boolean) => {
    const next = new Set(set);
    if (on) next.add(key);
    else next.delete(key);
    setter(next);
  };

  async function send() {
    if (fields.size + docs.size === 0) {
      setProblem(t("hrReqChooseSomething"));
      return;
    }
    setProblem("");
    setBusy(true);
    setFailure(null);
    const result = await hrCall<ProfileRequest>(
      hrEmployeeRequestsCreate({
        path: { employee_id: employeeId },
        body: {
          fields: [...fields],
          document_types: [...docs],
          ...(note.trim() ? { note: note.trim() } : {}),
        },
      }),
    );
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    onSent(t("hrReqSent"));
  }

  const nothing =
    fieldOptions.length === 0 && docOptions.length === 0 && (!documentsOn || types.data !== null);
  return (
    <FormSheet
      visible={visible}
      title={t("hrReqSheetTitle", { name })}
      onClose={onClose}
      testID="hr-request-sheet"
    >
      <Body tone="secondary">{t("hrReqSheetIntro")}</Body>
      {nothing ? <Body tone="secondary">{t("hrReqNothingToAsk")}</Body> : null}
      {fieldOptions.length ? (
        <View style={styles.group}>
          <Txt variant="label" tone="secondary">
            {t("hrReqFieldsGroup")}
          </Txt>
          {fieldOptions.map((f) => (
            <CheckRow
              key={f.key}
              label={f.label}
              help={asked("field", f.key) ? t("hrReqRequested") : undefined}
              disabled={asked("field", f.key)}
              checked={fields.has(f.key) && !asked("field", f.key)}
              onChange={(on) => toggle(fields, setFields, f.key, on)}
              testID={`hr-request-field-${f.key}`}
            />
          ))}
        </View>
      ) : null}
      {docOptions.length ? (
        <View style={styles.group}>
          <Txt variant="label" tone="secondary">
            {t("hrReqDocumentsGroup")}
          </Txt>
          {docOptions.map((x) => (
            <CheckRow
              key={x.id}
              label={x.name}
              help={asked("document", x.id) ? t("hrReqRequested") : undefined}
              disabled={asked("document", x.id)}
              checked={docs.has(x.id) && !asked("document", x.id)}
              onChange={(on) => toggle(docs, setDocs, x.id, on)}
              testID={`hr-request-doc-${x.id}`}
            />
          ))}
        </View>
      ) : null}
      <TextField
        label={t("hrReqNote")}
        value={note}
        onChangeText={setNote}
        error={fieldErrors(failure).note}
        testID="hr-request-note"
      />
      {problem ? <ErrorText testID="hr-request-problem">{problem}</ErrorText> : null}
      {failure && !failure.ok && !fieldErrors(failure).note ? (
        <ErrorText testID="hr-request-error">{errorText(failure)}</ErrorText>
      ) : null}
      <View style={styles.actions}>
        <Button label={t("cancel")} kind="text" fullWidth={false} onPress={onClose} />
        <Button
          label={t("hrReqSend")}
          icon={Send}
          fullWidth={false}
          busy={busy}
          onPress={() => void send()}
          testID="hr-request-send"
        />
      </View>
    </FormSheet>
  );
}

/** HR's list of the requests made to one employee, with Cancel on the open ones. */
export function EmployeeRequests({
  employeeId,
  canCancel,
  reloadKey,
  notify,
  onChanged,
}: {
  employeeId: string;
  canCancel: boolean;
  reloadKey: number;
  notify: (message: string) => void;
  onChanged: () => void;
}) {
  const loaded = useLoad(() => loadEmployeeRequests(employeeId), `${employeeId}#${reloadKey}`);
  const [cancelling, setCancelling] = useState<ProfileRequest | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const open = (loaded.data ?? []).filter((r) => r.status === "open");
  if (open.length === 0) return null;

  async function cancel() {
    if (!cancelling) return;
    setBusy(true);
    setProblem("");
    const result = await hrCall<ProfileRequest>(
      hrEmployeeRequestsCancel({
        path: { employee_id: employeeId, request_id: cancelling.id },
      }),
    );
    setBusy(false);
    if (!result.ok) {
      setProblem(errorText(result));
      return;
    }
    setCancelling(null);
    notify(t("hrReqCancelled"));
    loaded.reload();
    onChanged();
  }

  return (
    <SectionCard title={t("hrReqOpenTitle")} testID="hr-open-requests" padded={false}>
      {open.map((request) => (
        <View key={request.id} style={styles.request}>
          <Body tone="secondary">
            {t("hrReqBy", {
              name: request.requested_by?.display_name ?? "—",
              date: longDay(request.created_at.slice(0, 10)) ?? "",
            })}
          </Body>
          {request.note ? <Body>{request.note}</Body> : null}
          <ListGroup>
            {request.items.map((item) => (
              <ListRow
                key={item.id}
                title={item.label}
                subtitle={kindLabel(item.kind)}
                trailing={
                  <StatusPill
                    label={item.satisfied ? t("hrReqItemDone") : t("hrReqItemOpen")}
                    tone={item.satisfied ? "success" : "warning"}
                  />
                }
                testID={`hr-request-item-${item.key}`}
              />
            ))}
          </ListGroup>
          {canCancel ? (
            <Button
              label={t("hrReqCancel")}
              kind="outlined"
              fullWidth={false}
              onPress={() => {
                setProblem("");
                setCancelling(request);
              }}
              testID={`hr-request-cancel-${request.id}`}
            />
          ) : null}
        </View>
      ))}
      <ConfirmDialog
        visible={cancelling !== null}
        title={t("hrReqCancelTitle")}
        body={t("hrReqCancelBody")}
        confirmLabel={t("hrReqCancel")}
        danger
        busy={busy}
        error={problem}
        onCancel={() => setCancelling(null)}
        onConfirm={() => void cancel()}
        testID="hr-request-cancel-dialog"
      />
    </SectionCard>
  );
}

// --- the employee: answering --------------------------------------------------------------------

/** The line at the top of one's own record: what HR asked, or that the profile is complete. */
export function RequestsBanner({
  open,
  complete,
  onOpen,
}: {
  open: number;
  /** The profile has something to complete and it is complete. */
  complete: boolean;
  onOpen: () => void;
}) {
  if (open > 0)
    return (
      <View style={styles.banner}>
        <Notice icon={ClipboardList} testID="requests-banner">
          {open === 1 ? t("hrReqBannerOpenOne") : t("hrReqBannerOpen", { count: open })}
        </Notice>
        <Button
          label={t("hrReqBannerOpenLink")}
          kind="text"
          fullWidth={false}
          onPress={onOpen}
          testID="requests-banner-open"
        />
      </View>
    );
  if (complete)
    return (
      <Notice icon={CircleCheck} testID="requests-banner">
        {t("hrReqBannerDone")}
      </Notice>
    );
  return null;
}

function RequestedField({
  item,
  onSaved,
  notify,
}: {
  item: RequestItem;
  onSaved: () => void;
  notify: (message: string) => void;
}) {
  const field = item.field as FieldDef;
  const reference = useReferenceData();
  const country = useOrganizationCountry();
  const [draft, setDraft] = useState<Draft>(() => draftOf(field, null, null));
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const errors = valueErrors(fieldErrors(failure));

  async function save() {
    setBusy(true);
    setFailure(null);
    const result = await hrCall<Profile>(
      hrMyValuesUpdate({
        body: {
          values: { [field.key]: payloadOf(field, draft) },
        },
      }),
    );
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    notify(t("hrReqFieldSaved"));
    onSaved();
  }

  return (
    <View style={styles.requested} testID={`hr-requested-${field.key}`}>
      <DynamicField
        field={field}
        value={draft}
        onChange={setDraft}
        error={errors[field.key]}
        reference={reference}
        defaultCountry={country || undefined}
        onBusy={setUploading}
      />
      {failure && !failure.ok && Object.keys(errors).length === 0 ? (
        <ErrorText>{errorText(failure)}</ErrorText>
      ) : null}
      <Button
        label={`${t("hrReqSaveField")} ${field.label}`}
        fullWidth={false}
        busy={busy}
        disabled={uploading}
        onPress={() => void save()}
        testID={`hr-requested-save-${field.key}`}
      />
    </View>
  );
}

function UploadSheet({
  item,
  onClose,
  onDone,
}: {
  item: RequestItem;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const type = item.document_type;
  const [file, setFile] = useState<{ id: string; name: string; size: number } | null>(null);
  const [expires, setExpires] = useState("");
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const fields = fieldErrors(failure);

  async function save() {
    if (!file) {
      setProblem(t("hrReqFileRequired"));
      return;
    }
    if (type?.requires_expiry && !expires) {
      setProblem(t("hrDocumentExpiryRequired"));
      return;
    }
    setProblem("");
    setBusy(true);
    setFailure(null);
    const result = await hrCall<unknown>(
      hrMyDocumentsCreate({
        body: {
          document_type_id: item.key,
          file_id: file.id,
          issued_on: null,
          expires_on: expires || null,
        },
      }),
    );
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    onDone(t("hrReqUploadDone"));
  }
  return (
    <FormSheet
      visible
      title={t("hrReqUploadTitle", { document: item.label })}
      onClose={onClose}
      testID="hr-upload-sheet"
    >
      <FileInput
        label={t("hrReqFile")}
        purpose={HR_REQUEST_PURPOSE}
        value={file}
        onChange={setFile}
        onBusy={setUploading}
        error={problem || fields.file_id}
        testID="hr-upload-file"
      />
      <DateField
        label={t("hrExpiresOn")}
        value={expires}
        onChange={setExpires}
        error={fields.expires_on}
        testID="hr-upload-expires"
      />
      {failure && !failure.ok && !fields.file_id ? (
        <ErrorText testID="hr-upload-error">{errorText(failure)}</ErrorText>
      ) : null}
      <View style={styles.actions}>
        <Button label={t("cancel")} kind="text" fullWidth={false} onPress={onClose} />
        <Button
          label={t("save")}
          fullWidth={false}
          busy={busy}
          disabled={uploading}
          onPress={() => void save()}
          testID="hr-upload-save"
        />
      </View>
    </FormSheet>
  );
}

/** The "Requests" tab of one's own record. */
export function MyRequests({
  requests,
  reload,
  notify,
}: {
  requests: { data: ProfileRequest[] | null; failed: boolean };
  reload: () => void;
  notify: (message: string) => void;
}) {
  const [uploading, setUploading] = useState<RequestItem | null>(null);
  const open = (requests.data ?? []).filter((r) => r.status === "open");
  if (!requests.data)
    return requests.failed ? (
      <View style={styles.pad}>
        <ErrorText>{t("loadFailed")}</ErrorText>
        <Button label={t("retry")} kind="outlined" onPress={reload} />
      </View>
    ) : (
      <SkeletonRows count={3} />
    );
  if (open.length === 0)
    return (
      <SectionCard>
        <EmptyState icon={CircleCheck} title={t("hrReqMineEmpty")} testID="hr-requests-empty" />
      </SectionCard>
    );
  return (
    <View style={styles.stack} testID="hr-requests">
      {open.map((request) => (
        <SectionCard
          key={request.id}
          title={t("hrReqMineTitle")}
          testID={`hr-request-${request.id}`}
        >
          <View style={styles.pad}>
            <Body tone="secondary">
              {t("hrReqBy", {
                name: request.requested_by?.display_name ?? "—",
                date: longDay(request.created_at.slice(0, 10)) ?? "",
              })}
            </Body>
            {request.note ? <Notice testID="hr-request-note-shown">{request.note}</Notice> : null}
            {request.items.map((item) =>
              item.kind === "field" && item.field && !item.satisfied ? (
                <RequestedField key={item.id} item={item} onSaved={reload} notify={notify} />
              ) : (
                <View key={item.id} style={styles.row}>
                  <View style={styles.grow}>
                    <Txt variant="body">{item.label}</Txt>
                    <Txt variant="secondary" tone="muted">
                      {kindLabel(item.kind)}
                    </Txt>
                  </View>
                  {item.satisfied ? (
                    <StatusPill label={t("hrReqItemDone")} tone="success" />
                  ) : (
                    <Button
                      label={`${t("hrReqUpload")} ${item.label}`}
                      kind="outlined"
                      icon={FileUp}
                      fullWidth={false}
                      onPress={() => setUploading(item)}
                      testID={`hr-upload-${item.key}`}
                    />
                  )}
                </View>
              ),
            )}
          </View>
        </SectionCard>
      ))}
      {uploading ? (
        <UploadSheet
          item={uploading}
          onClose={() => setUploading(null)}
          onDone={(message) => {
            setUploading(null);
            notify(message);
            reload();
          }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.lg },
  pad: { padding: space.lg, gap: space.md },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    justifyContent: "space-between",
  },
  grow: { flex: 1 },
  group: { gap: space.xs },
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: space.sm },
  request: { padding: space.lg, gap: space.md },
  requested: { gap: space.sm },
  track: { height: 8, borderRadius: 4, overflow: "hidden" },
  fill: { height: 8 },
  banner: { gap: space.xs },
});
