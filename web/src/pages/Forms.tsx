import { useQueryPage } from "../queryState";
import {
  formsList,
  formsMySubmissionCancel,
  formsMySubmissionGet,
  formsMySubmissions,
  formsOpenGet,
  formsOpenList,
  formsSubmissionGet,
  formsSubmissionsList,
  formsSubmit,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { call } from "../api";
import { AnswerFields } from "../components/AnswerFields";
import { ConfirmDialog } from "../components/Dialog";
import { FileLink } from "../components/DynamicField";
import { useToast } from "../components/Toast";
import {
  Button,
  EmptyState,
  ErrorBanner,
  FilterSelect,
  Loading,
  Page,
  Pager,
  SectionCard,
  TableWrap,
} from "../components/ui";
import { AnswerList, AttachmentList, CsvButton, WorkStatus } from "../components/WorkBits";
import { formatDateTime } from "../format";
import { can } from "../permissions";
import { useSession } from "../session";
import { t, type MessageKey } from "../strings";
import {
  as,
  submissionStatus,
  useOn,
  valuesPayload,
  type Draft,
  type OpenForm,
  type Page as PageOf,
  type Submission,
} from "../workData";
import { NotFound } from "./Status";

const PAGE_SIZE = 20;

/** Forms I may fill in, and what I sent. */
export function FormsPage() {
  const on = useOn("forms", "submissions");
  const { me } = useSession();
  const [page, setPage] = useQueryPage();
  const open = useQuery({
    enabled: on,
    queryKey: ["forms", "open"],
    queryFn: () => call(formsOpenList({})).then((r) => as<OpenForm[]>(r)),
    retry: false,
  });
  const mine = useQuery({
    enabled: on,
    queryKey: ["forms", "mine", page],
    queryFn: () =>
      call(formsMySubmissions({ query: { page, page_size: PAGE_SIZE } })).then((r) =>
        as<PageOf<Submission>>(r),
      ),
    retry: false,
  });
  if (!on || !can(me, "forms.submission.create")) return <NotFound />;
  const rows = mine.data?.results ?? [];
  return (
    <Page title={t("frmTitle")} description={t("frmDescription")}>
      <SectionCard title={t("frmOpen")}>
        <ErrorBanner error={open.error} />
        {open.isPending ? (
          <Loading />
        ) : (open.data ?? []).length === 0 ? (
          <EmptyState icon={FileText} title={t("frmNoneOpen")} body={t("frmNoneOpenBody")} />
        ) : (
          <ul className="form-cards">
            {(open.data ?? []).map((f) => (
              <li key={f.id} className="form-card">
                <h3>
                  <Link to={`/forms/${f.id}/fill`}>{f.name}</Link>
                </h3>
                {f.description ? <p>{f.description}</p> : null}
                {f.requires_approval ? <p className="muted">{t("frmNeedsApproval")}</p> : null}
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
      <SectionCard title={t("frmMine")} flush>
        {mine.isPending ? (
          <Loading />
        ) : rows.length === 0 ? (
          <p className="muted card-pad">{t("frmMineNone")}</p>
        ) : (
          <>
            <SubmissionTable rows={rows} base="/forms/my" label={t("frmMine")} />
            <Pager
              page={page}
              pageSize={PAGE_SIZE}
              count={mine.data?.count ?? 0}
              onPage={setPage}
            />
          </>
        )}
      </SectionCard>
    </Page>
  );
}

export function SubmissionTable({
  rows,
  base,
  label,
  showPerson = false,
}: {
  rows: Submission[];
  base: string;
  label: string;
  showPerson?: boolean;
}) {
  return (
    <TableWrap label={label}>
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">{t("frmForm")}</th>
            {showPerson ? <th scope="col">{t("frmSubmitter")}</th> : null}
            <th scope="col">{t("frmSent")}</th>
            <th scope="col">{t("reqStatus")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((s) => (
            <tr key={s.id}>
              <th scope="row">
                <Link to={`${base}/${s.id}`}>{s.form.name}</Link>
              </th>
              {showPerson ? <td>{s.submitter.name}</td> : null}
              <td>{formatDateTime(s.created_at)}</td>
              <td>
                <WorkStatus status={submissionStatus(s)} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableWrap>
  );
}

/** Fill in one form. */
export function FillForm() {
  const { id = "" } = useParams();
  const on = useOn("forms", "submissions");
  const { me } = useSession();
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const form = useQuery({
    enabled: on,
    queryKey: ["forms", "open", id],
    queryFn: () => call(formsOpenGet({ path: { form_id: id } })).then((r) => as<OpenForm>(r)),
    retry: false,
  });
  const [draft, setDraft] = useState<Draft>({});
  const send = useMutation({
    mutationFn: () =>
      call(
        formsSubmit({
          path: { form_id: id },
          body: { values: valuesPayload(form.data?.fields ?? [], draft) },
        }),
      ),
    onSuccess: (made) => {
      toast(t("frmSentToast"));
      void queryClient.invalidateQueries({ queryKey: ["forms"] });
      navigate(`/forms/my/${as<{ id: string }>(made).id}`);
    },
  });
  if (!on || !can(me, "forms.submission.create")) return <NotFound />;
  if (form.isPending) return <Loading />;
  if (form.error || !form.data) return <NotFound />;
  const errors: Record<string, string> = {};
  const error = send.error as { fieldErrors?: () => Record<string, string> } | null;
  if (error?.fieldErrors) Object.assign(errors, error.fieldErrors());
  return (
    <Page
      title={form.data.name}
      description={form.data.description}
      back={{ to: "/forms", label: t("frmBack") }}
    >
      <SectionCard>
        <form
          className="stack"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            send.mutate();
          }}
        >
          <AnswerFields
            fields={form.data.fields}
            draft={draft}
            onChange={(key, value) => setDraft({ ...draft, [key]: value })}
            errors={errors}
            filePurpose="forms.attachment"
          />
          {form.data.requires_approval ? <p className="muted">{t("frmNeedsApproval")}</p> : null}
          <ErrorBanner error={send.error} />
          <div className="form-actions">
            <Button kind="primary" type="submit" busy={send.isPending}>
              {t("frmSend")}
            </Button>
          </div>
        </form>
      </SectionCard>
    </Page>
  );
}

function Answers({ submission }: { submission: Submission }) {
  return (
    <>
      <AnswerList
        rows={[
          { label: t("frmForm"), value: submission.form.name },
          { label: t("frmSubmitter"), value: submission.submitter.name },
          { label: t("frmSent"), value: formatDateTime(submission.created_at) },
          { label: t("reqStatus"), value: <WorkStatus status={submissionStatus(submission)} /> },
          ...(submission.answers ?? []).map((a) => ({
            label: a.label,
            value:
              a.type === "file" ? (
                <FileLink file={{ id: String(a.value), name: t("frmAttached"), size: 0 }} />
              ) : (
                String(a.value)
              ),
          })),
        ]}
      />
      <AttachmentList files={submission.attachments ?? []} />
    </>
  );
}

/** My submission (``own``) or one in my scope. */
export function SubmissionPage({ own }: { own: boolean }) {
  const { id = "" } = useParams();
  const on = useOn("forms", "submissions");
  const { me } = useSession();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const detail = useQuery({
    enabled: on,
    queryKey: ["forms", own ? "my" : "scoped", id],
    queryFn: () =>
      (own
        ? call(formsMySubmissionGet({ path: { submission_id: id } }))
        : call(formsSubmissionGet({ path: { submission_id: id } }))
      ).then((r) => as<Submission>(r)),
    retry: false,
  });
  const cancel = useMutation({
    mutationFn: () => call(formsMySubmissionCancel({ path: { submission_id: id } })),
    onSuccess: () => {
      toast(t("frmWithdrawn"));
      setConfirm(false);
      void queryClient.invalidateQueries({ queryKey: ["forms"] });
    },
  });
  if (!on || !can(me, own ? "forms.submission.create" : "forms.submission.view"))
    return <NotFound />;
  if (detail.isPending) return <Loading />;
  if (detail.error || !detail.data) return <NotFound />;
  const s = detail.data;
  return (
    <Page
      title={s.form.name}
      back={{ to: own ? "/forms" : "/forms/submissions", label: t("frmBack") }}
      actions={
        own && s.can_cancel ? (
          <Button kind="danger" onClick={() => setConfirm(true)}>
            {t("frmWithdraw")}
          </Button>
        ) : null
      }
    >
      <SectionCard>
        <Answers submission={s} />
        {s.approval_request_id && own ? (
          <p>
            <Link to={`/approvals/${s.approval_request_id}`}>{t("reqSeeApproval")}</Link>
          </p>
        ) : null}
      </SectionCard>
      <ConfirmDialog
        open={confirm}
        title={t("frmWithdraw")}
        body={t("frmWithdrawBody")}
        confirmLabel={t("frmWithdraw")}
        danger
        busy={cancel.isPending}
        error={<ErrorBanner error={cancel.error} />}
        onConfirm={() => cancel.mutate()}
        onCancel={() => setConfirm(false)}
      />
    </Page>
  );
}

/** Submissions of the people I may see, one form at a time for the CSV. */
export function SubmissionsPage() {
  const on = useOn("forms", "submissions");
  const { me } = useSession();
  const [form, setForm] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useQueryPage("subs.");
  const forms = useQuery({
    enabled: on && can(me, "forms.form.manage"),
    queryKey: ["forms", "all"],
    queryFn: () => call(formsList({})),
  });
  const list = useQuery({
    enabled: on,
    queryKey: ["forms", "scoped", { form, status, page }],
    queryFn: () =>
      call(
        formsSubmissionsList({
          query: {
            form: form || undefined,
            status: status || undefined,
            page,
            page_size: PAGE_SIZE,
          },
        }),
      ).then((r) => as<PageOf<Submission>>(r)),
    retry: false,
  });
  if (!on || !can(me, "forms.submission.view")) return <NotFound />;
  const rows = list.data?.results ?? [];
  const names = new Map<string, string>();
  for (const s of rows) names.set(s.form.id, s.form.name);
  for (const f of as<{ id: string; name: string }[]>(forms.data ?? [])) names.set(f.id, f.name);
  return (
    <Page
      title={t("frmSubmissions")}
      description={t("frmSubmissionsDescription")}
      actions={
        form ? (
          <CsvButton
            label={t("downloadCsv")}
            name="form-submissions.csv"
            path={`/api/v1/forms/submissions/export?${new URLSearchParams({ form, ...(status ? { status } : {}) })}`}
          />
        ) : null
      }
    >
      <SectionCard flush>
        <div className="toolbar toolbar-fields">
          <FilterSelect
            label={t("frmForm")}
            value={form}
            onChange={(e) => {
              setForm(e.target.value);
              setPage(1);
            }}
            options={[
              { value: "", label: t("frmAllForms") },
              ...[...names].map(([value, label]) => ({ value, label })),
            ]}
          />
          <FilterSelect
            label={t("reqStatus")}
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            options={[
              { value: "", label: t("reqAllStatuses") },
              ...["submitted", "approved", "rejected", "cancelled"].map((s) => ({
                value: s,
                label: t(`workStatus.${s}` as MessageKey),
              })),
            ]}
          />
        </div>
        {!form ? <p className="muted card-pad">{t("frmPickToExport")}</p> : null}
        <ErrorBanner error={list.error} />
        {list.isPending ? (
          <Loading />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={FileText}
            title={t("frmSubmissionsNone")}
            body={t("frmSubmissionsNoneBody")}
          />
        ) : (
          <>
            <SubmissionTable
              rows={rows}
              base="/forms/submissions"
              label={t("frmSubmissions")}
              showPerson
            />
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
