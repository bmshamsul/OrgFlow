/** Requisitions on the phone: my requisitions, a new one, one in detail (history, comments, the
 * actions the server allows), the team's, the report and the types (administration). */
import {
  requisitionTypesCreate,
  requisitionTypesDelete,
  requisitionTypesUpdate,
  requisitionsComment,
  requisitionsFulfil,
  requisitionsGet,
  requisitionsPdf,
  requisitionsMyAttach,
  requisitionsMyCancel,
  requisitionsMyComment,
  requisitionsMyCreate,
  requisitionsMyGet,
  requisitionsMyPdf,
  requisitionsMyResubmit,
  requisitionsMySubmit,
  requisitionsMyUpdate,
  requisitionsReportExport,
} from "@orgflow/api-client";
import { ClipboardList, FileBarChart, PackageCheck, Plus } from "lucide-react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useRef, useState } from "react";
import { Share, StyleSheet, View } from "react-native";

import { useParamState } from "../paramState";
import { call, errorText, fieldErrors, useLoad } from "../admin/api";
import { useSession } from "../SessionContext";
import { AttachmentRow } from "../leave/Attachments";
import { FileInput } from "../hr/FileInput";
import type { Draft } from "../hr/model";
import { longDay, relativeTime } from "../format";
import { PrintPdfButton } from "../print/PrintPdf";
import { t, type MessageKey } from "../strings";
import { space } from "../theme";
import {
  Button,
  CheckRow,
  ConfirmDialog,
  DateField,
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
  Snackbar,
  TextField,
  Txt,
} from "../ui";
import { workAccess } from "./access";
import {
  PAGE_SIZE,
  loadMyRequisitions,
  loadRequisitionReport,
  loadRequisitionTypes,
  loadTeamRequisitions,
} from "./api";
import { AnswerFields, FieldDefsEditor, WorkStatus, statusLabel, usePageFeed } from "./Bits";
import {
  CATEGORIES,
  REQUISITION_FIELD_TYPES,
  REQUISITION_STATUSES,
  draftFrom,
  money,
  savedValues,
  valuesPayload,
  type Drafts,
  type FieldDef,
  type Requisition,
  type RequisitionType,
} from "./model";

function StatusFilter({
  value,
  onChange,
  statuses,
}: {
  value: string;
  onChange: (value: string) => void;
  statuses: string[];
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <FilterChip
        label={t("workStatusFilter")}
        value={value ? statusLabel(value) : null}
        onPress={() => setOpen(true)}
        testID="filter-status"
      />
      <Picker
        visible={open}
        title={t("workStatusFilter")}
        options={statuses.map((key) => ({ key, label: statusLabel(key) }))}
        selected={value || null}
        clearLabel={t("workAllStatuses")}
        onClose={() => setOpen(false)}
        onSelect={(key) => {
          setOpen(false);
          onChange(key ?? "");
        }}
        testID="filter-status-picker"
      />
    </>
  );
}

function RequisitionRows({
  rows,
  showRequester,
}: {
  rows: Requisition[];
  showRequester?: boolean;
}) {
  return (
    <ListGroup>
      {rows.map((r) => (
        <ListRow
          key={r.id}
          icon={ClipboardList}
          title={r.title}
          subtitle={[
            r.number || t("reqDraftNumber"),
            showRequester ? r.requester.full_name : null,
            r.requisition_type.name,
            money(r.amount, r.currency) || null,
            statusLabel(r.status),
          ]
            .filter(Boolean)
            .join(" · ")}
          onPress={() => router.push({ pathname: "/requisition/[id]", params: { id: r.id } })}
          testID={`requisition-${r.id}`}
        />
      ))}
    </ListGroup>
  );
}

function Feed({
  feed,
  showRequester,
  empty,
}: {
  feed: ReturnType<typeof usePageFeed<Requisition>>;
  showRequester?: boolean;
  empty: string;
}) {
  if (feed.loading) return <SkeletonRows count={3} />;
  if (feed.failed)
    return (
      <View style={styles.pad}>
        <ErrorText testID="requisitions-error">{t("loadFailed")}</ErrorText>
        <Button label={t("retry")} kind="outlined" onPress={feed.reload} />
      </View>
    );
  if (feed.rows.length === 0)
    return <EmptyState icon={PackageCheck} title={empty} testID="requisitions-empty" />;
  return (
    <>
      <RequisitionRows rows={feed.rows} showRequester={showRequester} />
      {feed.hasMore ? (
        <View style={styles.pad}>
          <Button
            label={t("loadMore")}
            kind="outlined"
            busy={feed.loadingMore}
            onPress={feed.more}
            testID="requisitions-more"
          />
        </View>
      ) : null}
    </>
  );
}

export function MyRequisitions() {
  const [status, setStatus] = useParamState("status");
  const feed = usePageFeed<Requisition>(
    (page) => loadMyRequisitions(page, status),
    status,
    PAGE_SIZE,
  );
  return (
    <Screen
      testID="my-requisitions"
      refreshing={false}
      onRefresh={feed.reload}
      overlay={
        <Fab
          label={t("reqNew")}
          icon={Plus}
          onPress={() => router.push("/requisitions/new")}
          testID="requisition-new"
        />
      }
    >
      <View style={styles.row}>
        <StatusFilter value={status} onChange={setStatus} statuses={[...REQUISITION_STATUSES]} />
      </View>
      <SectionCard padded={false}>
        <Feed feed={feed} empty={t("reqNone")} />
      </SectionCard>
    </Screen>
  );
}

export function TeamRequisitions() {
  const [status, setStatus] = useParamState("status");
  const feed = usePageFeed<Requisition>(
    (page) => loadTeamRequisitions(page, status),
    status,
    PAGE_SIZE,
  );
  return (
    <Screen testID="team-requisitions" refreshing={false} onRefresh={feed.reload}>
      <View style={styles.row}>
        <StatusFilter
          value={status}
          onChange={setStatus}
          statuses={REQUISITION_STATUSES.filter((s) => s !== "draft")}
        />
      </View>
      <SectionCard padded={false}>
        <Feed feed={feed} showRequester empty={t("reqNone")} />
      </SectionCard>
    </Screen>
  );
}

type Form = {
  typeId: string;
  title: string;
  description: string;
  amount: string;
  neededBy: string;
  draft: Drafts;
};

/** A new requisition (no ``id``) or a draft being edited. */
export function RequisitionForm() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const types = useLoad(() => loadRequisitionTypes(false), "types");
  const existing = useLoad<Requisition>(
    () => call(requisitionsMyGet({ path: { requisition_id: String(id) } })) as never,
    String(id ?? ""),
    Boolean(id),
  );
  const [form, setForm] = useState<Form | null>(null);
  const [picking, setPicking] = useState(false);
  const [files, setFiles] = useState<{ id: string; name: string; size: number }[]>([]);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [problem, setProblem] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const kinds = types.data ?? [];
  const loaded = existing.data;
  const current: Form =
    form ??
    (loaded && kinds.length
      ? {
          typeId: loaded.requisition_type.id,
          title: loaded.title,
          description: loaded.description,
          amount: loaded.amount ?? "",
          neededBy: loaded.needed_by ?? "",
          draft: draftFrom(
            kinds.find((k) => k.id === loaded.requisition_type.id)?.fields ?? [],
            loaded.values,
          ),
        }
      : { typeId: "", title: "", description: "", amount: "", neededBy: "", draft: {} });
  const kind = kinds.find((k) => k.id === current.typeId);
  const set = (patch: Partial<Form>) => setForm({ ...current, ...patch });

  // The draft this screen has made (or is editing) and the files already attached to it, so a
  // failed send never leaves a second draft or attaches a file twice.
  const madeRef = useRef<string | null>(null);
  const attachedRef = useRef<Set<string>>(new Set());

  async function save(submit: boolean) {
    setBusy(true);
    setProblem("");
    setErrors({});
    const body = {
      requisition_type_id: current.typeId,
      title: current.title,
      description: current.description,
      amount: current.amount === "" ? null : current.amount,
      needed_by: current.neededBy || null,
      values: valuesPayload(kind?.fields ?? [], current.draft),
    };
    const draftId = id ? String(id) : madeRef.current;
    const saved = await (draftId
      ? call(requisitionsMyUpdate({ path: { requisition_id: draftId }, body }))
      : call(requisitionsMyCreate({ body })));
    if (!saved.ok) {
      setBusy(false);
      setErrors(fieldErrors(saved));
      setProblem(errorText(saved));
      return;
    }
    const made = saved.data as unknown as Requisition;
    madeRef.current = made.id;
    for (const file of files) {
      if (attachedRef.current.has(file.id)) continue;
      const attached = await call(
        requisitionsMyAttach({ path: { requisition_id: made.id }, body: { file_id: file.id } }),
      );
      if (!attached.ok) {
        setBusy(false);
        setProblem(errorText(attached));
        return;
      }
      attachedRef.current.add(file.id);
    }
    if (submit) {
      const sent = await call(requisitionsMySubmit({ path: { requisition_id: made.id } }));
      if (!sent.ok) {
        setBusy(false);
        setErrors(fieldErrors(sent));
        setProblem(errorText(sent));
        // The draft exists now; stay here so the messages stay, and update it on the next press.
        return;
      }
    }
    setBusy(false);
    router.replace({ pathname: "/requisition/[id]", params: { id: made.id } });
  }

  if (types.loading || (id && existing.loading))
    return (
      <Screen testID="requisition-form">
        <Skeleton height={200} />
      </Screen>
    );
  return (
    <Screen testID="requisition-form">
      <PickerField
        label={t("reqType")}
        value={kind?.name ?? ""}
        disabled={Boolean(id)}
        onPress={() => setPicking(true)}
        error={errors.requisition_type_id}
        testID="requisition-type"
      />
      <Picker
        visible={picking}
        title={t("reqType")}
        options={kinds.map((k) => ({ key: k.id, label: k.name, detail: k.description }))}
        selected={current.typeId || null}
        onClose={() => setPicking(false)}
        onSelect={(key) => {
          setPicking(false);
          if (key) set({ typeId: key, draft: {} });
        }}
        testID="requisition-type-picker"
      />
      <TextField
        label={t("reqTitle")}
        value={current.title}
        maxLength={200}
        onChangeText={(title) => set({ title })}
        error={errors.title}
        testID="requisition-title"
      />
      <TextField
        label={t("reqDescription")}
        value={current.description}
        multiline
        numberOfLines={3}
        textAlignVertical="top"
        onChangeText={(description) => set({ description })}
        error={errors.description}
        testID="requisition-description"
      />
      {kind ? (
        <>
          <TextField
            label={kind.amount_required ? t("reqAmount") : t("reqAmountOptional")}
            value={current.amount}
            keyboardType="decimal-pad"
            onChangeText={(amount) => set({ amount })}
            error={errors.amount}
            testID="requisition-amount"
          />
          <DateField
            label={t("reqNeededBy")}
            value={current.neededBy}
            onChange={(neededBy) => set({ neededBy })}
            error={errors.needed_by}
            testID="requisition-needed"
          />
          <AnswerFields
            fields={kind.fields}
            draft={current.draft}
            onChange={(key, value: Draft) => set({ draft: { ...current.draft, [key]: value } })}
            errors={errors}
            onBusy={setUploading}
          />
          <FileInput
            label={t("reqAttach")}
            purpose="requisitions.attachment"
            value={null}
            onChange={(file) => file && setFiles((all) => [...all, file])}
            onBusy={setUploading}
            testID="requisition-file"
          />
          {files.map((f) => (
            <Txt key={f.id} variant="secondary" tone="muted">
              {f.name}
            </Txt>
          ))}
        </>
      ) : null}
      {problem ? <ErrorText testID="requisition-error">{problem}</ErrorText> : null}
      <Button
        label={t("reqSend")}
        busy={busy}
        missing={!kind ? t("missingKind") : null}
        disabled={uploading}
        onPress={() => void save(true)}
        testID="requisition-send"
      />
      <Button
        label={t("reqSaveDraft")}
        kind="outlined"
        missing={!kind ? t("missingKind") : null}
        disabled={busy || uploading}
        onPress={() => void save(false)}
        testID="requisition-save"
      />
    </Screen>
  );
}

export function RequisitionDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSession();
  const access = workAccess(me);
  const loaded = useLoad<Requisition>(async () => {
    if (access.reqMine) {
      const own = await call(requisitionsMyGet({ path: { requisition_id: id } }));
      if (own.ok || !access.reqTeam) return own as never;
    }
    return call(requisitionsGet({ path: { requisition_id: id } })) as never;
  }, id);
  const r = loaded.data;
  const own = Boolean(r && r.requester.id === me?.employee?.id);
  const [confirm, setConfirm] = useState<"cancel" | "fulfil" | null>(null);
  const [note, setNote] = useState("");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function run(what: string) {
    setBusy(true);
    setError("");
    const path = { requisition_id: id };
    const result =
      what === "cancel"
        ? await call(requisitionsMyCancel({ path }))
        : what === "submit"
          ? await call(requisitionsMySubmit({ path }))
          : what === "fulfil"
            ? await call(requisitionsFulfil({ path, body: { note } }))
            : what === "resubmit"
              ? await call(requisitionsMyResubmit({ path, body: {} }))
              : await (own
                  ? call(requisitionsMyComment({ path, body: { body: comment } }))
                  : call(requisitionsComment({ path, body: { body: comment } })));
    setBusy(false);
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    setConfirm(null);
    setComment("");
    setMessage(t("workSaved"));
    if (what === "resubmit") {
      router.replace({
        pathname: "/requisition/[id]",
        params: { id: (result.data as unknown as { id: string }).id },
      });
      return;
    }
    loaded.reload();
  }

  if (!r)
    return (
      <Screen testID="requisition">
        {loaded.failed ? (
          <>
            <ErrorText>{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={loaded.reload} />
          </>
        ) : (
          <Skeleton height={200} />
        )}
      </Screen>
    );
  return (
    <Screen
      testID="requisition"
      overlay={
        <Snackbar message={message} onDismiss={() => setMessage("")} testID="requisition-flash" />
      }
    >
      <PageHeader icon={PackageCheck} title={r.title} subtitle={r.number || t("reqDraftNumber")}>
        <WorkStatus status={r.status} />
      </PageHeader>
      {r.can_edit ? (
        <>
          <Button
            label={t("reqSend")}
            busy={busy}
            onPress={() => void run("submit")}
            testID="requisition-submit"
          />
          <Button
            label={t("edit")}
            kind="outlined"
            onPress={() => router.push({ pathname: "/requisitions/edit", params: { id: r.id } })}
            testID="requisition-edit"
          />
        </>
      ) : null}
      {r.can_resubmit ? (
        <Button
          label={t("reqApplyAgain")}
          onPress={() => void run("resubmit")}
          testID="requisition-again"
        />
      ) : null}
      <PrintPdfButton
        id={r.id}
        name={`requisition-${r.number || "draft"}.pdf`}
        load={() =>
          own && access.reqMine
            ? call(requisitionsMyPdf({ path: { requisition_id: r.id }, parseAs: "arrayBuffer" }))
            : call(requisitionsPdf({ path: { requisition_id: r.id }, parseAs: "arrayBuffer" }))
        }
        testID="requisition-print"
      />
      {r.can_fulfil ? (
        <Button
          label={t("reqMarkFulfilled")}
          onPress={() => {
            setError("");
            setConfirm("fulfil");
          }}
          testID="requisition-fulfil"
        />
      ) : null}
      {r.can_cancel ? (
        <Button
          label={t("reqWithdraw")}
          kind="danger"
          onPress={() => {
            setError("");
            setConfirm("cancel");
          }}
          testID="requisition-cancel"
        />
      ) : null}
      <SectionCard title={t("reqDetails")} padded={false}>
        <ListGroup>
          <ListRow title={t("reqRequester")} value={r.requester.full_name} />
          <ListRow title={t("reqType")} value={r.requisition_type.name} />
          {r.description ? <ListRow title={t("reqDescription")} value={r.description} /> : null}
          {r.amount !== null ? (
            <ListRow
              title={t("reqAmount")}
              value={money(r.amount, r.currency)}
              testID="requisition-amount-row"
            />
          ) : null}
          {r.needed_by ? <ListRow title={t("reqNeededBy")} value={longDay(r.needed_by)} /> : null}
          {r.value_rows.map((row) => (
            <ListRow key={row.key} title={row.label} value={row.value} />
          ))}
          {r.note ? <ListRow title={t("reqFulfilNote")} value={r.note} /> : null}
          {(r.attachments ?? []).map((f) => (
            <AttachmentRow key={f.id} file={f} />
          ))}
        </ListGroup>
      </SectionCard>
      {r.approval_request_id && own ? (
        <Button
          label={t("reqSeeApproval")}
          kind="outlined"
          onPress={() =>
            router.push({ pathname: "/approval/[id]", params: { id: r.approval_request_id ?? "" } })
          }
          testID="requisition-approval"
        />
      ) : null}
      <SectionCard title={t("reqHistory")} padded={false}>
        <ListGroup>
          {(r.history ?? []).map((h) => (
            <ListRow
              key={`${h.at}-${h.to_status}`}
              title={statusLabel(h.to_status)}
              subtitle={[h.by_name, relativeTime(h.at), h.note].filter(Boolean).join(" · ")}
              chevron={false}
            />
          ))}
        </ListGroup>
      </SectionCard>
      {r.status !== "draft" ? (
        <SectionCard title={t("reqComments")} padded={false}>
          <ListGroup>
            {(r.comments ?? []).length === 0 ? (
              <ListRow title={t("reqNoComments")} chevron={false} />
            ) : (
              (r.comments ?? []).map((c) => (
                <ListRow
                  key={c.id}
                  title={c.body}
                  subtitle={[c.author_name, relativeTime(c.created_at)].filter(Boolean).join(" · ")}
                  chevron={false}
                />
              ))
            )}
          </ListGroup>
          <View style={styles.pad}>
            <TextField
              label={t("reqAddComment")}
              value={comment}
              multiline
              onChangeText={setComment}
              testID="requisition-comment"
            />
            <Button
              label={t("reqPostComment")}
              kind="outlined"
              disabled={!comment.trim()}
              busy={busy}
              onPress={() => void run("comment")}
              testID="requisition-comment-send"
            />
            {error && !confirm ? <ErrorText>{error}</ErrorText> : null}
          </View>
        </SectionCard>
      ) : null}
      <ConfirmDialog
        visible={confirm === "cancel"}
        title={t("reqWithdraw")}
        body={t("reqWithdrawBody")}
        confirmLabel={t("reqWithdraw")}
        danger
        busy={busy}
        error={error}
        onConfirm={() => void run("cancel")}
        onCancel={() => setConfirm(null)}
        testID="requisition-confirm-cancel"
      />
      <ConfirmDialog
        visible={confirm === "fulfil"}
        title={t("reqMarkFulfilled")}
        confirmLabel={t("reqMarkFulfilled")}
        busy={busy}
        error={error}
        onConfirm={() => void run("fulfil")}
        onCancel={() => setConfirm(null)}
        testID="requisition-confirm-fulfil"
      >
        <TextField
          label={t("reqFulfilNote")}
          value={note}
          maxLength={500}
          onChangeText={setNote}
          testID="requisition-fulfil-note"
        />
      </ConfirmDialog>
    </Screen>
  );
}

const GROUPS = ["type", "department", "status", "month"];

export function RequisitionReport() {
  const year = new Date().getFullYear();
  const [group, setGroup] = useState("type");
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState("");
  const from = `${year}-01-01`;
  const to = `${year}-12-31`;
  const report = useLoad(() => loadRequisitionReport(group, from, to), group);
  const data = report.data;

  async function share() {
    setError("");
    const result = await call(requisitionsReportExport({ query: { group, from, to } }));
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    await Share.share({
      message: result.data as unknown as string,
      title: `requisitions-${from}-${to}.csv`,
    });
  }

  return (
    <Screen testID="requisition-report" refreshing={false} onRefresh={report.reload}>
      <PickerField
        label={t("reqReportGroup")}
        value={t(`reqGroup.${group}` as MessageKey)}
        onPress={() => setPicking(true)}
        testID="report-group"
      />
      <Picker
        visible={picking}
        title={t("reqReportGroup")}
        options={GROUPS.map((key) => ({ key, label: t(`reqGroup.${key}` as MessageKey) }))}
        selected={group}
        onClose={() => setPicking(false)}
        onSelect={(key) => {
          setPicking(false);
          if (key) setGroup(key);
        }}
      />
      {report.loading ? (
        <SkeletonRows count={3} />
      ) : report.failed || !data ? (
        <ErrorText>{t("loadFailed")}</ErrorText>
      ) : data.rows.length === 0 ? (
        <EmptyState icon={FileBarChart} title={t("workNothingHere")} />
      ) : (
        <SectionCard padded={false}>
          <ListGroup>
            {data.rows.map((row) => (
              <ListRow
                key={row.key || row.label}
                title={row.label}
                value={`${t("reqCount", { count: row.count })} · ${money(row.amount, "")}`}
                chevron={false}
                testID={`report-row-${row.key || row.label}`}
              />
            ))}
            <ListRow
              title={t("reqTotal", {
                count: data.total_count,
                amount: money(data.total_amount, ""),
              })}
              chevron={false}
            />
          </ListGroup>
        </SectionCard>
      )}
      {error ? <ErrorText>{error}</ErrorText> : null}
      <Button
        label={t("reqShareCsv")}
        kind="outlined"
        onPress={() => void share()}
        testID="report-share"
      />
    </Screen>
  );
}

// --- types (administration) -------------------------------------------------------------------------

export function RequisitionTypes() {
  const types = useLoad(() => loadRequisitionTypes(true), "types-admin");
  return (
    <Screen
      testID="requisition-types"
      refreshing={false}
      onRefresh={types.reload}
      overlay={
        <Fab
          label={t("reqTypeAdd")}
          icon={Plus}
          onPress={() => router.push("/admin/requisition-type/new")}
          testID="requisition-type-add"
        />
      }
    >
      {types.loading ? (
        <SkeletonRows count={3} />
      ) : (
        <SectionCard padded={false}>
          <ListGroup>
            {(types.data ?? []).map((k) => (
              <ListRow
                key={k.id}
                title={k.name}
                subtitle={`${t(`reqCategory.${k.category}` as MessageKey)} · ${k.fields.filter((f) => !f.retired).length} ${t("reqFields")}${k.is_active ? "" : ` · ${t("inactive")}`}`}
                onPress={() =>
                  router.push({ pathname: "/admin/requisition-type/[id]", params: { id: k.id } })
                }
                testID={`requisition-type-${k.id}`}
              />
            ))}
          </ListGroup>
        </SectionCard>
      )}
    </Screen>
  );
}

export function RequisitionTypeEditor() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const creating = id === "new";
  const types = useLoad(() => loadRequisitionTypes(true), "types-admin");
  const found: RequisitionType | undefined = (types.data ?? []).find((k) => k.id === id);
  const [draft, setDraft] = useState<{
    name: string;
    category: string;
    description: string;
    amountRequired: boolean;
    active: boolean;
    fields: FieldDef[];
  } | null>(null);
  const [picking, setPicking] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const form =
    draft ??
    (found
      ? {
          name: found.name,
          category: found.category,
          description: found.description,
          amountRequired: found.amount_required,
          active: found.is_active,
          fields: found.fields,
        }
      : {
          name: "",
          category: "custom",
          description: "",
          amountRequired: false,
          active: true,
          fields: [],
        });
  const set = (patch: Partial<typeof form>) => setDraft({ ...form, ...patch });
  const locked = new Set(found?.in_use ? found.fields.map((f) => f.key) : []);

  async function save() {
    setBusy(true);
    setError("");
    setErrors({});
    const body = {
      name: form.name.trim(),
      category: form.category,
      description: form.description,
      amount_required: form.amountRequired,
      fields: form.fields.map((f) => ({ ...f, key: f.key || undefined })),
      ...(creating ? {} : { is_active: form.active }),
    };
    const result = await call(
      creating
        ? requisitionTypesCreate({ body })
        : requisitionTypesUpdate({ path: { type_id: String(id) }, body }),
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
    const result = await call(requisitionTypesDelete({ path: { type_id: String(id) } }));
    setBusy(false);
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    router.back();
  }

  if (!creating && types.loading)
    return (
      <Screen testID="requisition-type-editor">
        <Skeleton height={200} />
      </Screen>
    );
  return (
    <Screen testID="requisition-type-editor">
      <TextField
        label={t("reqTypeName")}
        value={form.name}
        maxLength={100}
        onChangeText={(name) => set({ name })}
        error={errors.name}
        testID="type-name"
      />
      <PickerField
        label={t("reqCategory")}
        value={t(`reqCategory.${form.category}` as MessageKey)}
        onPress={() => setPicking(true)}
        testID="type-category"
      />
      <Picker
        visible={picking}
        title={t("reqCategory")}
        options={CATEGORIES.map((key) => ({ key, label: t(`reqCategory.${key}` as MessageKey) }))}
        selected={form.category}
        onClose={() => setPicking(false)}
        onSelect={(key) => {
          setPicking(false);
          if (key) set({ category: key });
        }}
      />
      <TextField
        label={t("reqDescription")}
        value={form.description}
        multiline
        maxLength={500}
        onChangeText={(description) => set({ description })}
        testID="type-description"
      />
      <CheckRow
        label={t("reqAmountRequiredSwitch")}
        checked={form.amountRequired}
        onChange={(amountRequired) => set({ amountRequired })}
        testID="type-amount-required"
      />
      {!creating ? (
        <CheckRow
          label={t("reqTypeActive")}
          checked={form.active}
          onChange={(active) => set({ active })}
          testID="type-active"
        />
      ) : null}
      <Txt variant="cardTitle">{t("reqFields")}</Txt>
      <FieldDefsEditor
        fields={form.fields}
        onChange={(fields) => set({ fields })}
        types={REQUISITION_FIELD_TYPES}
        locked={locked}
        saved={savedValues(found?.fields ?? [])}
        errors={errors}
      />
      {error ? <ErrorText testID="type-error">{error}</ErrorText> : null}
      <Button label={t("save")} busy={busy} onPress={() => void save()} testID="type-save" />
      {!creating ? (
        <Button
          label={t("reqTypeDelete")}
          kind="danger"
          onPress={() => setConfirm(true)}
          testID="type-delete"
        />
      ) : null}
      <ConfirmDialog
        visible={confirm}
        title={t("reqTypeDelete")}
        body={t("reqTypeDeleteBody")}
        confirmLabel={t("delete")}
        danger
        busy={busy}
        error={error}
        onConfirm={() => void remove()}
        onCancel={() => setConfirm(false)}
        testID="type-confirm"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  pad: { padding: space.lg, gap: space.md },
  row: { flexDirection: "row", gap: space.sm },
});
