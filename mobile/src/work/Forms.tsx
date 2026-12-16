/** Forms on the phone: the forms open to me and what I sent, filling one in, one submission, the
 * submissions of people I may see, and (administration) creating and changing forms. */
import {
  formsCreate,
  formsDelete,
  formsMySubmissionCancel,
  formsMySubmissionGet,
  formsSubmissionGet,
  formsSubmissionsExport,
  formsSubmit,
  formsUpdate,
} from "@orgflow/api-client";
import { FileText, Plus } from "lucide-react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Share, StyleSheet, View } from "react-native";

import { call, errorText, fieldErrors, useLoad } from "../admin/api";
import { openAttachment } from "../files";
import { relativeTime } from "../format";
import { t, type MessageKey } from "../strings";
import { space } from "../theme";
import {
  Button,
  CheckRow,
  ConfirmDialog,
  EmptyState,
  ErrorText,
  Fab,
  FilterChip,
  ListGroup,
  ListRow,
  PageHeader,
  Picker,
  PickerField,
  Screen,
  SectionCard,
  Skeleton,
  SkeletonRows,
  TextField,
  Txt,
} from "../ui";
import {
  PAGE_SIZE,
  loadAccessLevels,
  loadForms,
  loadMySubmissions,
  loadOpenForm,
  loadOpenForms,
  loadSubmissions,
} from "./api";
import { AnswerFields, FieldDefsEditor, WorkStatus, statusLabel, usePageFeed } from "./Bits";
import {
  AUDIENCES,
  FORM_FIELD_TYPES,
  savedValues,
  submissionStatus,
  valuesPayload,
  type Drafts,
  type FieldDef,
  type FormDef,
  type Submission,
} from "./model";
import type { Draft } from "../hr/model";
import { useBranches, useDepartments } from "../admin/data";

function SubmissionRows({
  rows,
  mine,
  showPerson,
}: {
  rows: Submission[];
  mine: boolean;
  showPerson?: boolean;
}) {
  return (
    <ListGroup>
      {rows.map((s) => (
        <ListRow
          key={s.id}
          icon={FileText}
          title={s.form.name}
          subtitle={[
            showPerson ? s.submitter.name : null,
            relativeTime(s.created_at),
            statusLabel(submissionStatus(s)),
          ]
            .filter(Boolean)
            .join(" · ")}
          onPress={() =>
            router.push({
              pathname: mine ? "/forms/my/[id]" : "/forms/submission/[id]",
              params: { id: s.id },
            })
          }
          testID={`submission-${s.id}`}
        />
      ))}
    </ListGroup>
  );
}

export function FormsHome() {
  const open = useLoad(() => loadOpenForms(), "open");
  const mine = usePageFeed<Submission>((page) => loadMySubmissions(page), "mine", PAGE_SIZE);
  const refresh = () => {
    open.reload();
    mine.reload();
  };
  return (
    <Screen testID="forms" refreshing={false} onRefresh={refresh}>
      <SectionCard title={t("frmOpen")} padded={false}>
        {open.loading ? (
          <SkeletonRows count={2} />
        ) : (open.data ?? []).length === 0 ? (
          <EmptyState icon={FileText} title={t("frmNoneOpen")} testID="forms-empty" />
        ) : (
          <ListGroup>
            {(open.data ?? []).map((f) => (
              <ListRow
                key={f.id}
                icon={FileText}
                title={f.name}
                subtitle={f.requires_approval ? t("frmNeedsApproval") : f.description}
                onPress={() => router.push({ pathname: "/forms/fill/[id]", params: { id: f.id } })}
                testID={`form-${f.id}`}
              />
            ))}
          </ListGroup>
        )}
      </SectionCard>
      <SectionCard title={t("frmMine")} padded={false}>
        {mine.loading ? (
          <SkeletonRows count={2} />
        ) : mine.rows.length === 0 ? (
          <ListGroup>
            <ListRow title={t("frmMineNone")} chevron={false} />
          </ListGroup>
        ) : (
          <>
            <SubmissionRows rows={mine.rows} mine />
            {mine.hasMore ? (
              <View style={styles.pad}>
                <Button label={t("loadMore")} kind="outlined" onPress={mine.more} />
              </View>
            ) : null}
          </>
        )}
      </SectionCard>
    </Screen>
  );
}

export function FillForm() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const form = useLoad(() => loadOpenForm(String(id)), String(id));
  const [draft, setDraft] = useState<Drafts>({});
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const f = form.data;

  async function send() {
    if (!f) return;
    setBusy(true);
    setError("");
    setErrors({});
    const result = await call(
      formsSubmit({ path: { form_id: f.id }, body: { values: valuesPayload(f.fields, draft) } }),
    );
    setBusy(false);
    if (!result.ok) {
      setErrors(fieldErrors(result));
      setError(errorText(result));
      return;
    }
    router.replace({
      pathname: "/forms/my/[id]",
      params: { id: (result.data as unknown as { id: string }).id },
    });
  }

  if (!f)
    return (
      <Screen testID="form-fill">
        {form.failed ? <ErrorText>{t("loadFailed")}</ErrorText> : <Skeleton height={200} />}
      </Screen>
    );
  return (
    <Screen testID="form-fill">
      <PageHeader icon={FileText} title={f.name} subtitle={f.description} />
      <AnswerFields
        fields={f.fields}
        draft={draft}
        onChange={(key, value: Draft) => setDraft({ ...draft, [key]: value })}
        errors={errors}
        filePurpose="forms.attachment"
        onBusy={setUploading}
      />
      {f.requires_approval ? (
        <Txt variant="secondary" tone="muted">
          {t("frmNeedsApproval")}
        </Txt>
      ) : null}
      {error ? <ErrorText testID="form-error">{error}</ErrorText> : null}
      <Button
        label={t("frmSend")}
        busy={busy}
        disabled={uploading}
        onPress={() => void send()}
        testID="form-send"
      />
    </Screen>
  );
}

/** A submission: mine (``own``), or one of someone in my scope. */
export function SubmissionDetail({ own }: { own: boolean }) {
  const { id } = useLocalSearchParams<{ id: string }>();
  const loaded = useLoad<Submission>(
    () =>
      (own
        ? call(formsMySubmissionGet({ path: { submission_id: String(id) } }))
        : call(formsSubmissionGet({ path: { submission_id: String(id) } }))) as never,
    `${own}-${id}`,
  );
  const s = loaded.data;
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!s)
    return (
      <Screen testID="submission">
        {loaded.failed ? <ErrorText>{t("loadFailed")}</ErrorText> : <Skeleton height={200} />}
      </Screen>
    );
  return (
    <Screen testID="submission">
      <PageHeader icon={FileText} title={s.form.name} subtitle={relativeTime(s.created_at)}>
        <WorkStatus status={submissionStatus(s)} />
      </PageHeader>
      <SectionCard padded={false}>
        <ListGroup>
          {!own ? <ListRow title={t("frmSubmitter")} value={s.submitter.name} /> : null}
          {(s.answers ?? []).map((a) =>
            a.type === "file" ? (
              <ListRow
                key={a.key}
                title={a.label}
                value={t("frmAttached")}
                onPress={() => void openAttachment({ id: String(a.value), name: a.label })}
                testID={`answer-${a.key}`}
              />
            ) : (
              <ListRow
                key={a.key}
                title={a.label}
                value={String(a.value)}
                testID={`answer-${a.key}`}
              />
            ),
          )}
        </ListGroup>
      </SectionCard>
      {own && s.approval_request_id ? (
        <Button
          label={t("reqSeeApproval")}
          kind="outlined"
          onPress={() =>
            router.push({ pathname: "/approval/[id]", params: { id: s.approval_request_id ?? "" } })
          }
          testID="submission-approval"
        />
      ) : null}
      {own && s.can_cancel ? (
        <Button
          label={t("frmWithdraw")}
          kind="danger"
          onPress={() => setConfirm(true)}
          testID="submission-withdraw"
        />
      ) : null}
      <ConfirmDialog
        visible={confirm}
        title={t("frmWithdraw")}
        body={t("frmWithdrawBody")}
        confirmLabel={t("frmWithdraw")}
        danger
        busy={busy}
        error={error}
        onConfirm={() => {
          setBusy(true);
          void call(formsMySubmissionCancel({ path: { submission_id: s.id } })).then((r) => {
            setBusy(false);
            if (!r.ok) {
              setError(errorText(r));
              return;
            }
            setConfirm(false);
            loaded.reload();
          });
        }}
        onCancel={() => setConfirm(false)}
        testID="submission-confirm"
      />
    </Screen>
  );
}

export function Submissions() {
  const [form, setForm] = useState("");
  const [status, setStatus] = useState("");
  const [picking, setPicking] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [error, setError] = useState("");
  const feed = usePageFeed<Submission>(
    (page) => loadSubmissions(page, form, status),
    `${form}|${status}`,
    PAGE_SIZE,
  );
  const names = new Map<string, string>();
  for (const s of feed.rows) names.set(s.form.id, s.form.name);
  async function share() {
    const result = await call(
      formsSubmissionsExport({ query: { form, ...(status ? { status } : {}) } }),
    );
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    await Share.share({ message: result.data as unknown as string, title: "form-submissions.csv" });
  }
  return (
    <Screen testID="submissions" refreshing={false} onRefresh={feed.reload}>
      <View style={styles.row}>
        <FilterChip
          label={t("frmForm")}
          value={form ? (names.get(form) ?? t("frmForm")) : null}
          onPress={() => setPicking(true)}
          testID="submissions-form"
        />
        <FilterChip
          label={t("workStatusFilter")}
          value={status ? statusLabel(status) : null}
          onPress={() => setStatusOpen(true)}
          testID="submissions-status"
        />
      </View>
      <Picker
        visible={picking}
        title={t("frmForm")}
        options={[...names].map(([key, label]) => ({ key, label }))}
        selected={form || null}
        clearLabel={t("frmAllForms")}
        onClose={() => setPicking(false)}
        onSelect={(key) => {
          setPicking(false);
          setForm(key ?? "");
        }}
        testID="submissions-form-picker"
      />
      <Picker
        visible={statusOpen}
        title={t("workStatusFilter")}
        options={["submitted", "approved", "rejected", "cancelled"].map((key) => ({
          key,
          label: statusLabel(key),
        }))}
        selected={status || null}
        clearLabel={t("workAllStatuses")}
        onClose={() => setStatusOpen(false)}
        onSelect={(key) => {
          setStatusOpen(false);
          setStatus(key ?? "");
        }}
      />
      <SectionCard padded={false}>
        {feed.loading ? (
          <SkeletonRows count={3} />
        ) : feed.rows.length === 0 ? (
          <EmptyState icon={FileText} title={t("frmSubmissionsNone")} />
        ) : (
          <>
            <SubmissionRows rows={feed.rows} mine={false} showPerson />
            {feed.hasMore ? (
              <View style={styles.pad}>
                <Button label={t("loadMore")} kind="outlined" onPress={feed.more} />
              </View>
            ) : null}
          </>
        )}
      </SectionCard>
      {error ? <ErrorText>{error}</ErrorText> : null}
      <Button
        label={form ? t("frmShareCsv") : t("frmPickToExport")}
        kind="outlined"
        disabled={!form}
        onPress={() => void share()}
        testID="submissions-share"
      />
    </Screen>
  );
}

// --- administration ---------------------------------------------------------------------------

export function FormsManage() {
  const forms = useLoad(() => loadForms(), "forms");
  return (
    <Screen
      testID="forms-manage"
      refreshing={false}
      onRefresh={forms.reload}
      overlay={
        <Fab
          label={t("frmNew")}
          icon={Plus}
          onPress={() => router.push("/admin/form/new")}
          testID="form-new"
        />
      }
    >
      {forms.loading ? (
        <SkeletonRows count={3} />
      ) : (
        <SectionCard padded={false}>
          <ListGroup>
            {(forms.data ?? []).map((f) => (
              <ListRow
                key={f.id}
                icon={FileText}
                title={f.name}
                subtitle={`${t(`frmAudience.${f.audience}` as MessageKey)} · ${t("frmSubmissionCount", { count: f.submission_count ?? 0 })}${f.is_active && f.accepts_submissions ? "" : ` · ${t("inactive")}`}`}
                onPress={() => router.push({ pathname: "/admin/form/[id]", params: { id: f.id } })}
                testID={`manage-form-${f.id}`}
              />
            ))}
          </ListGroup>
        </SectionCard>
      )}
    </Screen>
  );
}

type FormDraft = {
  name: string;
  description: string;
  audience: string;
  audienceIds: string[];
  isActive: boolean;
  accepts: boolean;
  approval: boolean;
  fields: FieldDef[];
};

export function FormEditor() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const creating = id === "new";
  const forms = useLoad(() => loadForms(), "forms");
  const levels = useLoad(() => loadAccessLevels(), "levels");
  const departments = useDepartments();
  const branches = useBranches();
  const found: FormDef | undefined = (forms.data ?? []).find((f) => f.id === id);
  const [draft, setDraft] = useState<FormDraft | null>(null);
  const [picking, setPicking] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const form: FormDraft =
    draft ??
    (found
      ? {
          name: found.name,
          description: found.description,
          audience: found.audience,
          audienceIds: found.audience_ids,
          isActive: found.is_active,
          accepts: found.accepts_submissions,
          approval: found.requires_approval,
          fields: found.fields,
        }
      : {
          name: "",
          description: "",
          audience: "everyone",
          audienceIds: [],
          isActive: true,
          accepts: true,
          approval: false,
          fields: [],
        });
  const set = (patch: Partial<FormDraft>) => setDraft({ ...form, ...patch });
  const used = (found?.submission_count ?? 0) > 0;
  const choices: { id: string; name: string }[] =
    form.audience === "departments"
      ? (departments.data ?? []).map((d) => ({ id: d.id, name: d.name }))
      : form.audience === "branches"
        ? (branches.data ?? []).map((b) => ({ id: b.id, name: b.name }))
        : (levels.data ?? []);

  async function save() {
    setBusy(true);
    setError("");
    setErrors({});
    const body = {
      name: form.name.trim(),
      description: form.description,
      audience: form.audience,
      audience_ids: form.audience === "everyone" ? [] : form.audienceIds,
      is_active: form.isActive,
      accepts_submissions: form.accepts,
      requires_approval: form.approval,
      fields: form.fields.map((f) => ({ ...f, key: f.key || undefined })),
    };
    const result = await call(
      creating ? formsCreate({ body }) : formsUpdate({ path: { form_id: String(id) }, body }),
    );
    setBusy(false);
    if (!result.ok) {
      setErrors(fieldErrors(result));
      setError(errorText(result));
      return;
    }
    router.back();
  }

  async function remove() {
    setBusy(true);
    const result = await call(formsDelete({ path: { form_id: String(id) } }));
    setBusy(false);
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    router.back();
  }

  if (!creating && forms.loading)
    return (
      <Screen testID="form-editor">
        <Skeleton height={200} />
      </Screen>
    );
  return (
    <Screen testID="form-editor">
      <TextField
        label={t("frmName")}
        value={form.name}
        maxLength={150}
        onChangeText={(name) => set({ name })}
        error={errors.name}
        testID="form-name"
      />
      <TextField
        label={t("reqDescription")}
        value={form.description}
        multiline
        maxLength={1000}
        onChangeText={(description) => set({ description })}
        testID="form-description"
      />
      <PickerField
        label={t("frmAudience")}
        value={t(`frmAudience.${form.audience}` as MessageKey)}
        onPress={() => setPicking(true)}
        testID="form-audience"
      />
      <Picker
        visible={picking}
        title={t("frmAudience")}
        options={AUDIENCES.map((key) => ({ key, label: t(`frmAudience.${key}` as MessageKey) }))}
        selected={form.audience}
        onClose={() => setPicking(false)}
        onSelect={(key) => {
          setPicking(false);
          if (key) set({ audience: key, audienceIds: [] });
        }}
        testID="form-audience-picker"
      />
      {form.audience !== "everyone" ? (
        <>
          <Txt variant="label" tone="secondary">
            {t("frmAudienceWho")}
          </Txt>
          {choices.map((c) => (
            <CheckRow
              key={c.id}
              label={c.name}
              checked={form.audienceIds.includes(c.id)}
              onChange={(on) =>
                set({
                  audienceIds: on
                    ? [...form.audienceIds, c.id]
                    : form.audienceIds.filter((x) => x !== c.id),
                })
              }
              testID={`form-audience-${c.id}`}
            />
          ))}
          {errors.audience_ids ? <ErrorText>{errors.audience_ids}</ErrorText> : null}
        </>
      ) : null}
      <CheckRow
        label={t("frmRequiresApproval")}
        checked={form.approval}
        onChange={(approval) => set({ approval })}
        testID="form-approval"
      />
      <CheckRow
        label={t("frmAccepting")}
        checked={form.accepts}
        onChange={(accepts) => set({ accepts })}
        testID="form-accepting"
      />
      <CheckRow
        label={t("frmActive")}
        checked={form.isActive}
        onChange={(isActive) => set({ isActive })}
        testID="form-active"
      />
      <Txt variant="cardTitle">{t("reqFields")}</Txt>
      {used ? (
        <Txt variant="secondary" tone="muted">
          {t("frmFieldsInUse")}
        </Txt>
      ) : null}
      <FieldDefsEditor
        fields={form.fields}
        onChange={(fields) => set({ fields })}
        types={FORM_FIELD_TYPES}
        locked={new Set(used ? (found?.fields ?? []).map((f) => f.key) : [])}
        saved={savedValues(found?.fields ?? [])}
        errors={errors}
      />
      {error ? <ErrorText testID="form-editor-error">{error}</ErrorText> : null}
      <Button label={t("save")} busy={busy} onPress={() => void save()} testID="form-save" />
      {!creating ? (
        <Button
          label={t("frmDelete")}
          kind="danger"
          onPress={() => setConfirm(true)}
          testID="form-delete"
        />
      ) : null}
      <ConfirmDialog
        visible={confirm}
        title={t("frmDelete")}
        body={t("frmDeleteBody")}
        confirmLabel={t("delete")}
        danger
        busy={busy}
        error={error}
        onConfirm={() => void remove()}
        onCancel={() => setConfirm(false)}
        testID="form-confirm"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  pad: { padding: space.lg, gap: space.md },
  row: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
});
