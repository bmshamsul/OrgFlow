import { useQueryPage, useQueryState } from "../queryState";
import {
  requisitionTypesList,
  requisitionsComment,
  requisitionsFulfil,
  requisitionsGet,
  requisitionsMyAttach,
  requisitionsMyCancel,
  requisitionsMyComment,
  requisitionsMyCreate,
  requisitionsMyGet,
  requisitionsMyList,
  requisitionsMyResubmit,
  requisitionsMySubmit,
  requisitionsMyUpdate,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ClipboardList, Plus, Send } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { ApiError, call } from "../api";
import { AnswerFields } from "../components/AnswerFields";
import { ConfirmDialog } from "../components/Dialog";
import { PrintButton } from "../components/PrintPdf";
import { FileChooser } from "../components/DynamicField";
import { TextArea } from "../components/LeaveBits";
import { useToast } from "../components/Toast";
import {
  Button,
  ButtonLink,
  EmptyState,
  ErrorBanner,
  FilterSelect,
  Loading,
  Page,
  Pager,
  SectionCard,
  SelectField,
  TableWrap,
  TextField,
  fieldError,
} from "../components/ui";
import { AnswerList, AttachmentList, WorkStatus } from "../components/WorkBits";
import { formatDate, formatDateTime } from "../format";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import {
  REQUISITION_STATUSES,
  as,
  draftFrom,
  money,
  useOn,
  valuesPayload,
  type Draft,
  type Page as PageOf,
  type Requisition,
  type RequisitionType,
  type StoredFile,
} from "../workData";
import { NotFound } from "./Status";
import { FormProblem, useFormGuard } from "../components/formFocus";

const PAGE_SIZE = 20;

export function useRequisitionTypes(includeInactive = false, enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["requisitions", "types", { includeInactive }],
    queryFn: () =>
      call(
        requisitionTypesList({ query: { include_inactive: includeInactive || undefined } }),
      ).then((r) => as<RequisitionType[]>(r)),
  });
}

/** The screens of the person's own requisitions. */
export function MyRequisitions() {
  const on = useOn("requisitions", "requests");
  const { me } = useSession();
  const [status, setStatus] = useQueryState("status", "");
  const [page, setPage] = useQueryPage();
  const list = useQuery({
    enabled: on,
    queryKey: ["requisitions", "mine", { status, page }],
    queryFn: () =>
      call(
        requisitionsMyList({ query: { page, page_size: PAGE_SIZE, status: status || undefined } }),
      ).then((r) => as<PageOf<Requisition>>(r)),
    retry: false,
  });
  if (!on || !can(me, "requisitions.request.create")) return <NotFound />;
  const rows = list.data?.results ?? [];
  return (
    <Page
      title={t("reqMine")}
      description={t("reqMineDescription")}
      actions={
        <ButtonLink kind="primary" icon={Plus} to="/requisitions/new">
          {t("reqNew")}
        </ButtonLink>
      }
    >
      <SectionCard flush>
        <div className="toolbar">
          <FilterSelect
            label={t("reqFilterStatus")}
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            options={[
              { value: "", label: t("reqAllStatuses") },
              ...REQUISITION_STATUSES.map((s) => ({ value: s, label: t(`workStatus.${s}`) })),
            ]}
          />
        </div>
        <ErrorBanner error={list.error} />
        {list.isPending ? (
          <Loading />
        ) : rows.length === 0 ? (
          <EmptyState icon={ClipboardList} title={t("reqNone")} body={t("reqNoneBody")} />
        ) : (
          <>
            <RequisitionTable rows={rows} label={t("reqMine")} />
            <Pager
              page={page}
              pageSize={PAGE_SIZE}
              count={list.data?.count ?? 0}
              onPage={setPage}
            />
          </>
        )}
      </SectionCard>
    </Page>
  );
}

export function RequisitionTable({
  rows,
  label,
  showRequester = false,
}: {
  rows: Requisition[];
  label: string;
  showRequester?: boolean;
}) {
  return (
    <TableWrap label={label}>
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">{t("reqNumber")}</th>
            <th scope="col">{t("reqTitle")}</th>
            {showRequester ? <th scope="col">{t("reqRequester")}</th> : null}
            <th scope="col">{t("reqType")}</th>
            <th scope="col" className="cell-num">
              {t("reqAmount")}
            </th>
            <th scope="col">{t("reqStatus")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td>{row.number || t("reqDraftNumber")}</td>
              <th scope="row">
                <Link to={`/requisitions/${row.id}`}>{row.title}</Link>
              </th>
              {showRequester ? <td>{row.requester.full_name}</td> : null}
              <td>{row.requisition_type.name}</td>
              <td className="cell-num">{money(row.amount, row.currency)}</td>
              <td>
                <WorkStatus status={row.status} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableWrap>
  );
}

type Form = {
  typeId: string;
  title: string;
  description: string;
  amount: string;
  neededBy: string;
  draft: Draft;
};

/** A new requisition, or a draft being edited (``/requisitions/new``, ``/requisitions/:id/edit``). */
export function RequisitionEdit() {
  const formGuard = useFormGuard();
  const { id } = useParams();
  const on = useOn("requisitions", "requests");
  const { me } = useSession();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const toast = useToast();
  const types = useRequisitionTypes(false, on);
  const existing = useQuery({
    enabled: on && Boolean(id),
    queryKey: ["requisitions", "mine", id],
    queryFn: () =>
      call(requisitionsMyGet({ path: { requisition_id: id ?? "" } })).then((r) =>
        as<Requisition>(r),
      ),
  });
  const [form, setForm] = useState<Form | null>(null);
  const [files, setFiles] = useState<StoredFile[]>([]);
  const [picked, setPicked] = useState<StoredFile | null>(null);
  const madeRef = useRef<string | null>(null);
  const attachedRef = useRef<Set<string>>(new Set());
  const loaded = existing.data;
  const kinds = types.data ?? [];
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

  const save = useMutation({
    mutationFn: async (submit: boolean) => {
      const body = {
        requisition_type_id: current.typeId,
        title: current.title,
        description: current.description,
        amount: current.amount === "" ? null : current.amount,
        needed_by: current.neededBy || null,
        values: valuesPayload(kind?.fields ?? [], current.draft),
      };
      // A draft made by an earlier press (submit failed) is updated, never made again.
      const draftId = id ?? madeRef.current;
      let saved: Requisition;
      if (draftId) {
        saved = as<Requisition>(
          await call(requisitionsMyUpdate({ path: { requisition_id: draftId }, body })),
        );
      } else {
        saved = as<Requisition>(await call(requisitionsMyCreate({ body })));
        madeRef.current = saved.id;
      }
      for (const file of files) {
        if (attachedRef.current.has(file.id)) continue;
        await call(
          requisitionsMyAttach({ path: { requisition_id: saved.id }, body: { file_id: file.id } }),
        );
        attachedRef.current.add(file.id);
      }
      if (submit)
        saved = as<Requisition>(
          await call(requisitionsMySubmit({ path: { requisition_id: saved.id } })),
        );
      return saved;
    },
    onSuccess: (saved, submit) => {
      toast(submit ? t("reqSubmitted") : t("reqDraftSaved"));
      void queryClient.invalidateQueries({ queryKey: ["requisitions"] });
      navigate(`/requisitions/${saved.id}`);
    },
  });
  if (!on || !can(me, "requisitions.request.create")) return <NotFound />;
  if (id && existing.isPending) return <Loading />;
  if (id && loaded && !loaded.can_edit) return <NotFound />;
  const errors = save.error instanceof ApiError ? save.error.fieldErrors() : {};
  const submitNow = (event: FormEvent) => {
    event.preventDefault();
    if (!formGuard.check([[!!kind, t("needKind")]])) return;
    save.mutate(true);
  };
  return (
    <Page
      title={id ? t("reqEditDraft") : t("reqNew")}
      back={{ to: id ? `/requisitions/${id}` : "/requisitions", label: t("reqBack") }}
    >
      <SectionCard>
        <form className="stack" onSubmit={submitNow} noValidate>
          <SelectField
            label={t("reqType")}
            value={current.typeId}
            disabled={Boolean(id)}
            onChange={(e) => set({ typeId: e.target.value, draft: {} })}
            options={[
              { value: "", label: t("choose") },
              ...kinds.map((k) => ({ value: k.id, label: k.name })),
            ]}
            error={errors["requisition_type_id"]}
          />
          {kind?.description ? <p className="muted">{kind.description}</p> : null}
          <TextField
            label={t("reqTitle")}
            value={current.title}
            maxLength={200}
            onChange={(e) => set({ title: e.target.value })}
            error={errors["title"]}
          />
          <TextArea
            label={t("reqDescription")}
            value={current.description}
            maxLength={2000}
            onChange={(e) => set({ description: e.target.value })}
            error={errors["description"]}
          />
          {kind ? (
            <>
              <TextField
                label={kind.amount_required ? t("reqAmount") : t("reqAmountOptional")}
                inputMode="decimal"
                value={current.amount}
                onChange={(e) => set({ amount: e.target.value })}
                error={errors["amount"]}
                aria-required={kind.amount_required || undefined}
              />
              <TextField
                label={t("reqNeededBy")}
                type="date"
                value={current.neededBy}
                onChange={(e) => set({ neededBy: e.target.value })}
                error={errors["needed_by"]}
              />
              <AnswerFields
                fields={kind.fields}
                draft={current.draft}
                onChange={(key, value) => set({ draft: { ...current.draft, [key]: value } })}
                errors={errors}
              />
              <FileChooser
                label={t("reqAttach")}
                purpose="requisitions.attachment"
                value={picked}
                onChange={(file) => {
                  setPicked(null);
                  if (file) setFiles((all) => [...all, file]);
                }}
              />
              {files.length ? (
                <ul className="attachment-list">
                  {files.map((f) => (
                    <li key={f.id}>{f.name}</li>
                  ))}
                </ul>
              ) : null}
            </>
          ) : null}
          <ErrorBanner error={save.error} />
          <FormProblem problem={formGuard.problem} />
          <div className="form-actions">
            <Button kind="primary" icon={Send} type="submit" busy={save.isPending}>
              {t("reqSend")}
            </Button>
            <Button disabled={!kind} busy={save.isPending} onClick={() => save.mutate(false)}>
              {t("reqSaveDraft")}
            </Button>
          </div>
        </form>
      </SectionCard>
    </Page>
  );
}

/** One requisition: for its requester (``own``) or for someone who may see it. */
export function RequisitionPage() {
  const { id = "" } = useParams();
  const on = useOn("requisitions", "requests");
  const { me } = useSession();
  const queryClient = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const mine = can(me, "requisitions.request.create");
  const view = can(me, "requisitions.request.view");
  const detail = useQuery({
    enabled: on && Boolean(id),
    queryKey: ["requisitions", "one", id],
    queryFn: async () => {
      try {
        if (mine)
          return as<Requisition>(await call(requisitionsMyGet({ path: { requisition_id: id } })));
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 404 || !view) throw error;
      }
      return as<Requisition>(await call(requisitionsGet({ path: { requisition_id: id } })));
    },
    retry: false,
  });
  const [comment, setComment] = useState("");
  const [note, setNote] = useState("");
  const [confirm, setConfirm] = useState<"cancel" | "fulfil" | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["requisitions"] });
  const requisition = detail.data;
  const owns = requisition?.requester.id === me?.employee?.id;
  const act = useMutation({
    mutationFn: async (what: string) => {
      const path = { requisition_id: id };
      if (what === "submit") return call(requisitionsMySubmit({ path }));
      if (what === "cancel") return call(requisitionsMyCancel({ path }));
      if (what === "fulfil") return call(requisitionsFulfil({ path, body: { note } }));
      if (what === "resubmit") return call(requisitionsMyResubmit({ path, body: {} }));
      const body = { body: comment };
      return owns
        ? call(requisitionsMyComment({ path, body }))
        : call(requisitionsComment({ path, body }));
    },
    onSuccess: (result, what) => {
      toast(t(`reqDone.${what}` as "reqDone.submit"));
      setConfirm(null);
      setComment("");
      void refresh();
      if (what === "resubmit") navigate(`/requisitions/${(result as { id: string }).id}`);
    },
  });
  if (!on) return <NotFound />;
  if (detail.isPending) return <Loading />;
  if (detail.error || !requisition) return <NotFound />;
  const r = requisition;
  return (
    <Page
      title={r.title}
      description={r.number || t("reqDraftNumber")}
      back={{ to: owns ? "/requisitions" : "/requisitions/team", label: t("reqBack") }}
      actions={
        <>
          {r.can_edit ? (
            <ButtonLink to={`/requisitions/${r.id}/edit`}>{t("edit")}</ButtonLink>
          ) : null}
          {r.can_edit ? (
            <Button
              kind="primary"
              icon={Send}
              busy={act.isPending}
              onClick={() => act.mutate("submit")}
            >
              {t("reqSend")}
            </Button>
          ) : null}
          {r.can_resubmit ? (
            <Button kind="primary" onClick={() => act.mutate("resubmit")}>
              {t("reqApplyAgain")}
            </Button>
          ) : null}
          {r.can_cancel ? (
            <Button kind="danger" onClick={() => setConfirm("cancel")}>
              {t("reqWithdraw")}
            </Button>
          ) : null}
          {r.can_fulfil ? (
            <Button kind="primary" onClick={() => setConfirm("fulfil")}>
              {t("reqMarkFulfilled")}
            </Button>
          ) : null}
          <PrintButton
            path={`/api/v1/requisitions/${owns && mine ? "me/" : ""}${r.id}/pdf`}
            name={`requisition-${r.number || "draft"}.pdf`}
          />
        </>
      }
    >
      <ErrorBanner error={act.error} />
      <SectionCard title={t("reqDetails")}>
        <AnswerList
          rows={[
            { label: t("reqStatus"), value: <WorkStatus status={r.status} /> },
            { label: t("reqRequester"), value: r.requester.full_name },
            { label: t("reqType"), value: r.requisition_type.name },
            { label: t("reqDescription"), value: r.description },
            { label: t("reqAmount"), value: money(r.amount, r.currency) },
            { label: t("reqNeededBy"), value: r.needed_by ? formatDate(r.needed_by) : "" },
            ...r.value_rows.map((row) => ({ label: row.label, value: row.value })),
            ...(r.note ? [{ label: t("reqFulfilNote"), value: r.note }] : []),
          ]}
        />
        {r.approval_request_id && (owns || can(me, "approvals.workflow.manage")) ? (
          <p>
            <Link to={`/approvals/${r.approval_request_id}`}>{t("reqSeeApproval")}</Link>
          </p>
        ) : null}
        <AttachmentList files={r.attachments ?? []} />
      </SectionCard>
      <SectionCard title={t("reqHistory")}>
        <ol className="timeline">
          {(r.history ?? []).map((h) => (
            <li key={`${h.at}-${h.to_status}`}>
              <WorkStatus status={h.to_status} /> {h.by_name ? <strong>{h.by_name}</strong> : null}{" "}
              <time dateTime={h.at}>{formatDateTime(h.at)}</time>
              {h.note ? <span className="muted"> — {h.note}</span> : null}
            </li>
          ))}
        </ol>
      </SectionCard>
      {r.status !== "draft" ? (
        <SectionCard title={t("reqComments")}>
          {(r.comments ?? []).length === 0 ? <p className="muted">{t("reqNoComments")}</p> : null}
          <ul className="comment-list">
            {(r.comments ?? []).map((c) => (
              <li key={c.id}>
                <p>
                  {c.author_name ? <strong>{c.author_name}</strong> : null} {c.body}
                </p>
                <time className="muted" dateTime={c.created_at}>
                  {formatDateTime(c.created_at)}
                </time>
              </li>
            ))}
          </ul>
          <TextArea
            label={t("reqAddComment")}
            value={comment}
            maxLength={2000}
            onChange={(e) => setComment(e.target.value)}
          />
          <Button
            disabled={!comment.trim()}
            busy={act.isPending}
            onClick={() => act.mutate("comment")}
          >
            {t("reqPostComment")}
          </Button>
        </SectionCard>
      ) : null}
      <ConfirmDialog
        open={confirm === "cancel"}
        title={t("reqWithdrawTitle")}
        body={t("reqWithdrawBody")}
        confirmLabel={t("reqWithdraw")}
        danger
        busy={act.isPending}
        onConfirm={() => act.mutate("cancel")}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmDialog
        open={confirm === "fulfil"}
        title={t("reqMarkFulfilled")}
        confirmLabel={t("reqMarkFulfilled")}
        busy={act.isPending}
        onConfirm={() => act.mutate("fulfil")}
        onCancel={() => setConfirm(null)}
      >
        <TextField
          label={t("reqFulfilNote")}
          value={note}
          maxLength={500}
          onChange={(e) => setNote(e.target.value)}
          error={fieldError(act.error, "note")}
        />
      </ConfirmDialog>
    </Page>
  );
}
