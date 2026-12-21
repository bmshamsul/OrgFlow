/** Requests for profile fields and documents (HR asks, the employee answers) and the computed
 * profile completion. There is no button for "complete": the server derives it. */
import {
  hrEmployeeRequestsCancel,
  hrEmployeeRequestsCreate,
  hrMyDocumentsCreate,
  hrMyValuesUpdate,
} from "@orgflow/api-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, ClipboardList, FileUp, Send } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router";

import { ApiError, call } from "../api";
import { formatDate } from "../format";
import {
  draftFromItem,
  emptyDraft,
  openItemCount,
  payloadValue,
  useDocumentTypes,
  useEmployeeRequests,
  useMyRequests,
  valueError,
  type Completion,
  type CompletionItem,
  type DraftValue,
  type HrFieldDef,
  type HrProfileData,
  type ProfileItem,
  type ProfileRequestRow,
  type RequestItem,
  type StoredFile,
} from "../hrData";
import { t } from "../strings";
import { ConfirmDialog, Modal } from "./Dialog";
import { DynamicField, FileChooser } from "./DynamicField";
import { TextArea } from "./LeaveBits";
import { useToast } from "./Toast";
import {
  Button,
  Checkbox,
  EmptyState,
  ErrorBanner,
  Loading,
  Notice,
  SectionCard,
  StatusPill,
  TextField,
  fieldError,
} from "./ui";

function kindLabel(kind: string): string {
  return kind === "field"
    ? t("hrReqKindField")
    : kind === "document"
      ? t("hrReqKindDocument")
      : t("hrReqKindCheck");
}

function WhoPill({ who }: { who: "hr" | "employee" }) {
  return (
    <StatusPill tone={who === "employee" ? "warning" : "neutral"}>
      {who === "employee" ? t("hrReqWhoEmployee") : t("hrReqWhoHr")}
    </StatusPill>
  );
}

/** The bar, the verdict and the list of what is missing. */
export function CompletionSummary({ completion }: { completion: Completion }) {
  return (
    <div className="hr-completion" data-testid="hr-completion">
      <div className="hr-completion-head">
        <progress
          className="hr-progress"
          max={100}
          value={completion.percent}
          aria-label={t("hrReqBarLabel")}
        />
        <span className="hr-completion-percent">
          {t("hrReqPercent", { percent: completion.percent })}
        </span>
        {completion.complete ? (
          <StatusPill tone="success">{t("hrReqComplete")}</StatusPill>
        ) : (
          <StatusPill tone="warning">
            {completion.missing.length + completion.hidden === 1
              ? t("hrReqMissingOne")
              : t("hrReqMissing", { count: completion.missing.length + completion.hidden })}
          </StatusPill>
        )}
      </div>
      {completion.missing.length > 0 ? (
        <ul className="hr-gap-list" aria-label={t("hrReqCompletionTitle")}>
          {completion.missing.map((item) => (
            <li key={`${item.kind}-${item.key}`} className="hr-gap">
              <span className="hr-gap-label">
                <strong>{item.label}</strong>
                <span className="muted">{kindLabel(item.kind)}</span>
              </span>
              <span className="hr-gap-who">
                {item.requested ? (
                  <StatusPill tone="neutral">{t("hrReqRequested")}</StatusPill>
                ) : null}
                <WhoPill who={item.who} />
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {completion.hidden > 0 ? (
        <p className="muted">{t("hrReqHidden", { count: completion.hidden })}</p>
      ) : null}
    </div>
  );
}

// --- HR: asking ------------------------------------------------------------------------------------

function RequestDialog({
  employeeId,
  name,
  profile,
  documentsOn,
  onClose,
}: {
  employeeId: string;
  name: string;
  profile: HrProfileData;
  documentsOn: boolean;
  onClose: () => void;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const types = useDocumentTypes(documentsOn);
  const gaps = profile.completion.missing;
  const asked = (kind: string, key: string) =>
    gaps.some((g) => g.kind === kind && g.key === key && g.requested);
  const missing = (kind: string, key: string) =>
    gaps.some((g) => g.kind === kind && g.key === key && !g.requested);
  // Fields HR may fill itself and that are still empty; files are asked for as documents.
  const fieldOptions = useMemo(
    () =>
      profile.sections.flatMap((s) =>
        s.fields
          .filter((f) => f.editable && f.field_type !== "file" && isEmptyValue(f.value))
          .map((f) => ({ ...f, section: s.name })),
      ),
    [profile.sections],
  );
  const docOptions = (types.data ?? []).filter((x) => x.is_active);
  const [fields, setFields] = useState<Set<string>>(
    () => new Set(fieldOptions.filter((f) => missing("field", f.key)).map((f) => f.key)),
  );
  const [docs, setDocs] = useState<Set<string>>(
    () => new Set(gaps.filter((g) => g.kind === "document" && !g.requested).map((g) => g.key)),
  );
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState<string>();
  const send = useMutation({
    mutationFn: () =>
      call(
        hrEmployeeRequestsCreate({
          path: { employee_id: employeeId },
          body: {
            fields: [...fields],
            document_types: [...docs],
            ...(note.trim() ? { note: note.trim() } : {}),
          },
        }),
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["hr", "requests"] });
      await queryClient.invalidateQueries({ queryKey: ["hr", "profile"] });
      toast(t("hrReqSent"));
      onClose();
    },
  });
  const toggle = (set: Set<string>, setter: (s: Set<string>) => void, key: string, on: boolean) => {
    const next = new Set(set);
    if (on) next.add(key);
    else next.delete(key);
    setter(next);
  };
  function submit(event: FormEvent) {
    event.preventDefault();
    if (fields.size + docs.size === 0) {
      setProblem(t("hrReqChooseSomething"));
      return;
    }
    setProblem(undefined);
    send.mutate();
  }
  const nothing = fieldOptions.length === 0 && docOptions.length === 0 && !types.isPending;
  return (
    <Modal open wide title={t("hrReqDialogTitle", { name })} onClose={onClose}>
      <form noValidate className="form-stack" onSubmit={submit}>
        <p className="muted">{t("hrReqDialogIntro")}</p>
        <ErrorBanner error={send.error} />
        {problem ? (
          <p role="alert" className="field-error">
            {problem}
          </p>
        ) : null}
        {nothing ? <p className="muted">{t("hrReqNothingToAsk")}</p> : null}
        {fieldOptions.length > 0 ? (
          <fieldset className="hr-request-group">
            <legend>{t("hrReqFieldsGroup")}</legend>
            <div className="hr-checks">
              {fieldOptions.map((f) => (
                <Checkbox
                  key={f.key}
                  label={`${f.label} (${f.section})`}
                  disabled={asked("field", f.key)}
                  checked={fields.has(f.key) && !asked("field", f.key)}
                  onChange={(event) => toggle(fields, setFields, f.key, event.target.checked)}
                />
              ))}
            </div>
          </fieldset>
        ) : null}
        {docOptions.length > 0 ? (
          <fieldset className="hr-request-group">
            <legend>{t("hrReqDocumentsGroup")}</legend>
            <div className="hr-checks">
              {docOptions.map((x) => (
                <Checkbox
                  key={x.id}
                  label={x.name}
                  disabled={asked("document", x.id)}
                  checked={docs.has(x.id) && !asked("document", x.id)}
                  onChange={(event) => toggle(docs, setDocs, x.id, event.target.checked)}
                />
              ))}
            </div>
          </fieldset>
        ) : null}
        <TextArea
          label={t("hrReqNote")}
          value={note}
          maxLength={500}
          onChange={(event) => setNote(event.target.value)}
          error={fieldError(send.error, "note")}
        />
        <div className="dialog-actions">
          <Button onClick={onClose}>{t("cancel")}</Button>
          <Button kind="primary" type="submit" icon={Send} busy={send.isPending}>
            {t("hrReqSend")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function isEmptyValue(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    value === "" ||
    (Array.isArray(value) && value.length === 0)
  );
}

function ItemStatus({ item }: { item: RequestItem }) {
  return item.satisfied ? (
    <StatusPill tone="success">{t("hrReqItemDone")}</StatusPill>
  ) : (
    <StatusPill tone="warning">{t("hrReqItemOpen")}</StatusPill>
  );
}

function RequestBlock({
  request,
  canCancel,
  onCancel,
}: {
  request: ProfileRequestRow;
  canCancel: boolean;
  onCancel: (request: ProfileRequestRow) => void;
}) {
  return (
    <li className="hr-request">
      <div className="hr-request-head">
        <p className="muted">
          {t("hrReqBy", {
            name: request.requested_by?.display_name ?? "—",
            date: formatDate(request.created_at.slice(0, 10)),
          })}
        </p>
        {request.status === "open" ? (
          canCancel ? (
            <Button kind="ghost" onClick={() => onCancel(request)}>
              {t("hrReqCancel")}
            </Button>
          ) : null
        ) : (
          <StatusPill tone={request.status === "completed" ? "success" : "neutral"}>
            {request.status === "completed" ? t("hrReqStatusCompleted") : t("hrReqStatusCancelled")}
          </StatusPill>
        )}
      </div>
      {request.note ? <p className="hr-multiline">{request.note}</p> : null}
      <ul className="hr-gap-list">
        {request.items.map((item) => (
          <li key={item.id} className="hr-gap">
            <span className="hr-gap-label">
              <strong>{item.label}</strong>
              <span className="muted">{kindLabel(item.kind)}</span>
            </span>
            <ItemStatus item={item} />
          </li>
        ))}
      </ul>
    </li>
  );
}

/** HR's view on the Personal tab: completion, the request button and the requests so far. */
export function CompletionCard({
  employeeId,
  name,
  profile,
  canRequest: canAsk,
  documentsOn,
}: {
  employeeId: string;
  name: string;
  profile: HrProfileData;
  canRequest: boolean;
  documentsOn: boolean;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  // Somebody who cannot sign in cannot be asked: HR fills in and uploads everything.
  const cannotSignIn = profile.can_sign_in === false;
  const canRequest = canAsk && !cannotSignIn;
  const requests = useEmployeeRequests(employeeId, true);
  const [asking, setAsking] = useState(false);
  const [cancelling, setCancelling] = useState<ProfileRequestRow | null>(null);
  const cancel = useMutation({
    mutationFn: (id: string) =>
      call(hrEmployeeRequestsCancel({ path: { employee_id: employeeId, request_id: id } })),
    onSuccess: async () => {
      setCancelling(null);
      await queryClient.invalidateQueries({ queryKey: ["hr", "requests"] });
      await queryClient.invalidateQueries({ queryKey: ["hr", "profile"] });
      toast(t("hrReqCancelled"));
    },
  });
  const all = requests.data ?? [];
  const open = all.filter((r) => r.status === "open");
  const closed = all.filter((r) => r.status !== "open").slice(0, 3);
  return (
    <SectionCard
      title={t("hrReqCompletionTitle")}
      actions={
        canRequest ? (
          <Button icon={ClipboardList} onClick={() => setAsking(true)}>
            {t("hrReqRequestButton")}
          </Button>
        ) : undefined
      }
    >
      <CompletionSummary completion={profile.completion} />
      {cannotSignIn && canAsk ? <p className="muted">{t("hrNoAccountNote")}</p> : null}
      {requests.isPending ? null : requests.error ? null : (
        <>
          {open.length > 0 ? (
            <section aria-label={t("hrReqOpenTitle")}>
              <h3 className="subsection-title">{t("hrReqOpenTitle")}</h3>
              <ul className="hr-request-list">
                {open.map((request) => (
                  <RequestBlock
                    key={request.id}
                    request={request}
                    canCancel={canRequest}
                    onCancel={setCancelling}
                  />
                ))}
              </ul>
            </section>
          ) : null}
          {closed.length > 0 ? (
            <section aria-label={t("hrReqClosedTitle")}>
              <h3 className="subsection-title">{t("hrReqClosedTitle")}</h3>
              <ul className="hr-request-list">
                {closed.map((request) => (
                  <RequestBlock
                    key={request.id}
                    request={request}
                    canCancel={false}
                    onCancel={setCancelling}
                  />
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}
      {asking ? (
        <RequestDialog
          employeeId={employeeId}
          name={name}
          profile={profile}
          documentsOn={documentsOn}
          onClose={() => setAsking(false)}
        />
      ) : null}
      <ConfirmDialog
        open={cancelling !== null}
        danger
        title={t("hrReqCancelTitle")}
        body={t("hrReqCancelBody")}
        confirmLabel={t("hrReqCancel")}
        busy={cancel.isPending}
        error={<ErrorBanner error={cancel.error} />}
        onCancel={() => {
          setCancelling(null);
          cancel.reset();
        }}
        onConfirm={() => cancelling && cancel.mutate(cancelling.id)}
      />
    </SectionCard>
  );
}

/** Documents tab (HR): required types the employee has no document of yet. */
export function MissingDocuments({ completion }: { completion: Completion | undefined }) {
  const missing = (completion?.missing ?? []).filter((m) => m.kind === "document");
  if (missing.length === 0) return null;
  return (
    <ul className="hr-gap-list" aria-label={t("hrReqDocMissing")} data-testid="hr-missing-docs">
      {missing.map((m: CompletionItem) => (
        <li key={m.key} className="hr-gap">
          <span className="hr-gap-label">
            <strong>{m.label}</strong>
            <span className="muted">{t("hrReqRequiredType")}</span>
          </span>
          <StatusPill tone="danger">{t("hrReqDocMissing")}</StatusPill>
        </li>
      ))}
    </ul>
  );
}

// --- the employee: answering -----------------------------------------------------------------------

/** The line at the top of one's own profile: what HR asked, or that the profile is complete. */
export function RequestsBanner({
  profile,
  tabHref,
}: {
  profile: HrProfileData | undefined;
  tabHref: string;
}) {
  const requests = useMyRequests(true);
  const count = openItemCount(requests.data);
  if (count > 0) {
    return (
      <div role="status" className="banner banner-info" data-testid="requests-banner">
        <ClipboardList size={18} aria-hidden="true" />
        <span>
          {count === 1 ? t("hrReqBannerOpenOne") : t("hrReqBannerOpen", { count })}{" "}
          <Link to={tabHref}>{t("hrReqBannerOpenLink")}</Link>
        </span>
      </div>
    );
  }
  if (profile?.completion && profile.completion.total > 0 && profile.completion.complete) {
    return (
      <div role="status" className="banner banner-success" data-testid="requests-banner">
        <CircleCheck size={18} aria-hidden="true" />
        <span>{t("hrReqBannerDone")}</span>
      </div>
    );
  }
  return null;
}

function RequestedField({ item }: { item: RequestItem }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const definition = item.field as HrFieldDef;
  const [draft, setDraft] = useState<DraftValue>(() =>
    draftFromItem({ ...definition, editable: true, value: null } as ProfileItem),
  );
  const save = useMutation({
    mutationFn: () =>
      call(
        hrMyValuesUpdate({
          body: { values: { [definition.key]: payloadValue(definition, draft) } },
        }),
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["hr", "requests"] });
      await queryClient.invalidateQueries({ queryKey: ["hr", "profile"] });
      toast(t("hrReqFieldSaved"));
    },
  });
  const errors = save.error instanceof ApiError ? save.error.fieldErrors() : {};
  return (
    <form
      noValidate
      className="form-stack hr-request-field"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <ErrorBanner error={Object.keys(errors).length > 0 ? null : save.error} />
      <DynamicField
        field={definition}
        value={draft ?? emptyDraft(definition)}
        onChange={setDraft}
        error={valueError(errors, definition.key)}
      />
      <div className="form-actions">
        <Button kind="primary" type="submit" busy={save.isPending}>
          {t("hrReqSaveField", { field: definition.label })}
        </Button>
      </div>
    </form>
  );
}

function UploadDialog({ item, onClose }: { item: RequestItem; onClose: () => void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const type = item.document_type;
  const [file, setFile] = useState<StoredFile | null>(null);
  const [issued, setIssued] = useState("");
  const [expires, setExpires] = useState("");
  const [problem, setProblem] = useState<Record<string, string>>({});
  const create = useMutation({
    mutationFn: () =>
      call(
        hrMyDocumentsCreate({
          body: {
            document_type_id: item.key,
            file_id: file?.id,
            issued_on: issued || null,
            expires_on: expires || null,
          },
        }),
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["hr"] });
      toast(t("hrReqUploadDone"));
      onClose();
    },
  });
  function submit(event: FormEvent) {
    event.preventDefault();
    const issues: Record<string, string> = {};
    if (!file) issues.file_id = t("hrReqFileRequired");
    if (type?.requires_expiry && !expires) issues.expires_on = t("hrExpiresRequired");
    setProblem(issues);
    if (Object.keys(issues).length === 0) create.mutate();
  }
  const message = (name: string) => problem[name] ?? fieldError(create.error, name);
  return (
    <Modal open title={t("hrReqUploadTitle", { document: item.label })} onClose={onClose}>
      <form noValidate className="form-stack" onSubmit={submit}>
        <ErrorBanner
          error={
            create.error instanceof ApiError && create.error.details.length ? null : create.error
          }
        />
        <FileChooser
          label={t("hrReqFile")}
          purpose="hr.request_document"
          value={file}
          onChange={setFile}
          error={message("file_id")}
        />
        <div className="form-grid">
          <TextField
            label={t("hrIssuedOn")}
            type="date"
            value={issued}
            onChange={(event) => setIssued(event.target.value)}
            error={message("issued_on")}
          />
          <TextField
            label={t("hrExpiresOn")}
            type="date"
            value={expires}
            min={issued || undefined}
            onChange={(event) => setExpires(event.target.value)}
            error={message("expires_on")}
          />
        </div>
        <div className="dialog-actions">
          <Button onClick={onClose}>{t("cancel")}</Button>
          <Button kind="primary" type="submit" busy={create.isPending}>
            {t("save")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** "Requests" tab of one's own profile: each asked field is filled in place, each asked document
 * has an upload button. */
export function RequestsTab() {
  const requests = useMyRequests(true);
  const [uploading, setUploading] = useState<RequestItem | null>(null);
  const open = (requests.data ?? []).filter((r) => r.status === "open");
  return (
    <SectionCard title={t("hrReqMineTitle")}>
      {requests.isPending ? (
        <Loading />
      ) : requests.error ? (
        <ErrorBanner error={requests.error} />
      ) : open.length === 0 ? (
        <EmptyState icon={CircleCheck} title={t("hrReqMineEmpty")} body={t("hrReqMineEmptyBody")} />
      ) : (
        <ul className="hr-request-list">
          {open.map((request) => (
            <li key={request.id} className="hr-request">
              <p className="muted">
                {t("hrReqBy", {
                  name: request.requested_by?.display_name ?? "—",
                  date: formatDate(request.created_at.slice(0, 10)),
                })}
              </p>
              {request.note ? <Notice>{request.note}</Notice> : null}
              <ul className="hr-request-items">
                {request.items.map((item) => (
                  <li key={item.id} className="hr-request-item">
                    {item.kind === "field" && item.field ? (
                      item.satisfied ? (
                        <span className="hr-gap">
                          <strong>{item.label}</strong>
                          <ItemStatus item={item} />
                        </span>
                      ) : (
                        <RequestedField item={item} />
                      )
                    ) : (
                      <span className="hr-gap">
                        <span className="hr-gap-label">
                          <strong>{item.label}</strong>
                          <span className="muted">{kindLabel("document")}</span>
                        </span>
                        {item.satisfied ? (
                          <ItemStatus item={item} />
                        ) : (
                          <Button icon={FileUp} onClick={() => setUploading(item)}>
                            {t("hrReqUpload", { document: item.label })}
                          </Button>
                        )}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
      {uploading ? <UploadDialog item={uploading} onClose={() => setUploading(null)} /> : null}
    </SectionCard>
  );
}
