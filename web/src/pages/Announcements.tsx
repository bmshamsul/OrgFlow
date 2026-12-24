import { useQueryPage, useQueryState } from "../queryState";
import {
  announcementsAcknowledge,
  announcementsArchive,
  announcementsAttachmentsAdd,
  announcementsAttachmentsRemove,
  announcementsCreate,
  announcementsDelete,
  announcementsGet,
  announcementsList,
  announcementsManaged,
  announcementsMarkRead,
  announcementsPublish,
  announcementsReaders,
  announcementsReport,
  announcementsUnschedule,
  announcementsUpdate,
  filesUpload,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, Check, Megaphone, Paperclip, Pin, Plus, Send, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { ApiError, call } from "../api";
import { ChipList, FileList, PersonPicker, TextBlocks, type Choice } from "../components/CommBits";
import { Combobox } from "../components/Combobox";
import { ConfirmDialog, Modal } from "../components/Dialog";
import { markNotificationsReadForLink } from "../components/Notifications";
import { TextArea } from "../components/LeaveBits";
import { useToast } from "../components/Toast";
import {
  Button,
  ButtonLink,
  Chip,
  DetailList,
  EmptyState,
  ErrorBanner,
  FilterSelect,
  Loading,
  Page,
  Pager,
  SectionCard,
  Segmented,
  StatusPill,
  Switch,
  TextField,
  fieldError,
} from "../components/ui";
import {
  as,
  isoToLocal,
  localToIso,
  mayManageAnnouncements,
  mayWriteAnnouncements,
  useCommOn,
  type AnnouncementDetail,
  type AnnouncementReader,
  type AnnouncementReport,
  type AnnouncementRow,
  type AnnouncementTarget,
  type Page as Paged,
} from "../commData";
import { useBranches, useDepartments, useRoles } from "../data";
import { formatDateTime, relativeTime } from "../format";
import { can, canEverywhere } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { useOrgZone } from "../attendanceData";
import { NotFound } from "./Status";
import { FormProblem, useFormGuard } from "../components/formFocus";

const PAGE_SIZE = 20;
const STATUS_TONE = {
  draft: "neutral",
  scheduled: "warning",
  published: "success",
  archived: "neutral",
} as const;

function useRefresh() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ["announcements"] });
}

function AnnouncementItem({ item, managed }: { item: AnnouncementRow; managed: boolean }) {
  const when = item.published_at ?? item.publish_at ?? item.created_at;
  const unread = !managed && !item.read;
  return (
    <li className={`ann-item${unread ? " ann-unread" : ""}`}>
      <Link to={`/announcements/${item.id}`} className="ann-link">
        <span className="ann-main">
          <span className="ann-title">
            {unread ? <span className="ann-dot" aria-hidden="true" /> : null}
            {item.title}
            {unread ? <span className="sr-only"> ({t("unread")})</span> : null}
          </span>
          <span className="ann-excerpt">{item.excerpt}</span>
          <span className="ann-meta">
            {item.author?.name ? <span>{item.author.name}</span> : null}
            <time dateTime={when} title={formatDateTime(when)}>
              {item.status === "scheduled" ? formatDateTime(when) : relativeTime(when)}
            </time>
          </span>
        </span>
        <span className="ann-tags">
          {item.pinned ? (
            <Chip icon={Pin} tone="primary">
              {t("cmPinned")}
            </Chip>
          ) : null}
          {managed ? (
            <StatusPill tone={STATUS_TONE[item.status]}>
              {t(`cmAnnStatus.${item.status}`)}
            </StatusPill>
          ) : null}
          {item.requires_acknowledgement ? (
            item.acknowledged ? (
              <Chip icon={Check}>{t("cmAcknowledged")}</Chip>
            ) : (
              <Chip tone="warning">{t("cmNeedsAck")}</Chip>
            )
          ) : null}
          {item.is_expired ? <Chip>{t("cmExpired")}</Chip> : null}
        </span>
      </Link>
    </li>
  );
}

function Feed() {
  const [filter, setFilter] = useQueryState("filter", "all");
  const [page, setPage] = useQueryPage();
  const list = useQuery({
    queryKey: ["announcements", "feed", { filter, page }],
    queryFn: () =>
      call(
        announcementsList({
          query: {
            page,
            page_size: PAGE_SIZE,
            unread: filter === "unread" || undefined,
            pending: filter === "pending" || undefined,
          },
        }),
      ).then((r) => as<Paged<AnnouncementRow>>(r)),
  });
  const rows = list.data?.results ?? [];
  return (
    <>
      <Segmented
        label={t("cmAnnFilter")}
        name="announcement-filter"
        value={filter}
        onChange={(value) => {
          setFilter(value);
          setPage(1);
        }}
        options={[
          { value: "all", label: t("all") },
          { value: "unread", label: t("unread") },
          { value: "pending", label: t("cmToAcknowledge") },
        ]}
      />
      <ErrorBanner error={list.error} />
      <SectionCard flush>
        {list.isPending ? (
          <Loading />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={Megaphone}
            title={filter === "all" ? t("cmAnnNone") : t("cmAnnNoneFiltered")}
            body={t("cmAnnNoneBody")}
          />
        ) : (
          <ul className="ann-list" aria-label={t("cmAnnouncements")}>
            {rows.map((item) => (
              <AnnouncementItem key={item.id} item={item} managed={false} />
            ))}
          </ul>
        )}
        {list.data && list.data.count > PAGE_SIZE ? (
          <Pager page={page} pageSize={PAGE_SIZE} count={list.data.count} onPage={setPage} />
        ) : null}
      </SectionCard>
    </>
  );
}

function Managed() {
  const [status, setStatus] = useState("");
  const [mine, setMine] = useState(false);
  const [page, setPage] = useQueryPage("mg.");
  const list = useQuery({
    queryKey: ["announcements", "managed", { status, mine, page }],
    queryFn: () =>
      call(
        announcementsManaged({
          query: {
            page,
            page_size: PAGE_SIZE,
            status: status || undefined,
            mine: mine || undefined,
          },
        }),
      ).then((r) => as<Paged<AnnouncementRow>>(r)),
  });
  const rows = list.data?.results ?? [];
  return (
    <>
      <div className="toolbar">
        <FilterSelect
          label={t("cmAnnStatusFilter")}
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            setPage(1);
          }}
          options={[
            { value: "", label: t("cmAllStatuses") },
            ...(["draft", "scheduled", "published", "archived"] as const).map((s) => ({
              value: s,
              label: t(`cmAnnStatus.${s}`),
            })),
          ]}
        />
        <label className="toolbar-check">
          <input
            type="checkbox"
            checked={mine}
            onChange={(event) => {
              setMine(event.target.checked);
              setPage(1);
            }}
          />
          {t("cmOnlyMine")}
        </label>
      </div>
      <ErrorBanner error={list.error} />
      <SectionCard flush>
        {list.isPending ? (
          <Loading />
        ) : rows.length === 0 ? (
          <EmptyState icon={Megaphone} title={t("cmAnnManagedNone")} />
        ) : (
          <ul className="ann-list" aria-label={t("cmAnnManaged")}>
            {rows.map((item) => (
              <AnnouncementItem key={item.id} item={item} managed />
            ))}
          </ul>
        )}
        {list.data && list.data.count > PAGE_SIZE ? (
          <Pager page={page} pageSize={PAGE_SIZE} count={list.data.count} onPage={setPage} />
        ) : null}
      </SectionCard>
    </>
  );
}

export function AnnouncementsPage() {
  const { me } = useSession();
  const on = useCommOn().announcements;
  const [view, setView] = useState("feed");
  if (!on) return <NotFound />;
  const staff = mayManageAnnouncements(me);
  return (
    <Page
      title={t("cmAnnouncements")}
      description={t("cmAnnouncementsDescription")}
      actions={
        mayWriteAnnouncements(me) ? (
          <ButtonLink kind="primary" icon={Plus} to="/announcements/new">
            {t("cmNewAnnouncement")}
          </ButtonLink>
        ) : undefined
      }
    >
      {staff ? (
        <Segmented
          label={t("cmAnnView")}
          name="announcement-view"
          value={view}
          onChange={setView}
          options={[
            { value: "feed", label: t("cmForMe") },
            { value: "managed", label: t("cmAnnManaged") },
          ]}
        />
      ) : null}
      {view === "managed" && staff ? <Managed /> : <Feed />}
    </Page>
  );
}

// --- one announcement ------------------------------------------------------------------------------

function ReadReport({ id, requiresAck }: { id: string; requiresAck: boolean }) {
  const [which, setWhich] = useState("all");
  const [page, setPage] = useQueryPage("rr.");
  const report = useQuery({
    queryKey: ["announcements", id, "report"],
    queryFn: () =>
      call(announcementsReport({ path: { announcement_id: id } })).then((r) =>
        as<AnnouncementReport>(r),
      ),
  });
  const readers = useQuery({
    queryKey: ["announcements", id, "readers", { which, page }],
    queryFn: () =>
      call(
        announcementsReaders({
          path: { announcement_id: id },
          query: { which, page, page_size: PAGE_SIZE },
        }),
      ).then((r) => as<Paged<AnnouncementReader>>(r)),
  });
  const data = report.data;
  return (
    <SectionCard title={t("cmReadReport")} description={t("cmReadReportDescription")}>
      <ErrorBanner error={report.error ?? readers.error} />
      {data ? (
        <>
          <dl className="cm-figures">
            <div>
              <dt>{t("cmAudience")}</dt>
              <dd>{data.audience}</dd>
            </div>
            <div>
              <dt>{t("cmRead")}</dt>
              <dd>
                {data.read}
                <span className="muted"> {t("cmOfAudience", { count: data.audience })}</span>
              </dd>
            </div>
            {requiresAck ? (
              <div>
                <dt>{t("cmAcknowledged")}</dt>
                <dd>
                  {data.acknowledged}
                  <span className="muted"> {t("cmOfAudience", { count: data.audience })}</span>
                </dd>
              </div>
            ) : null}
          </dl>
          {data.departments.length > 0 ? (
            <div className="table-wrap" role="region" aria-label={t("cmByDepartment")} tabIndex={0}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">{t("department")}</th>
                    <th scope="col">{t("cmAudience")}</th>
                    <th scope="col">{t("cmRead")}</th>
                    {requiresAck ? <th scope="col">{t("cmAcknowledged")}</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {data.departments.map((d) => (
                    <tr key={d.department_id ?? "none"}>
                      <th scope="row">{d.department}</th>
                      <td>{d.audience}</td>
                      <td>{d.read}</td>
                      {requiresAck ? <td>{d.acknowledged}</td> : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </>
      ) : report.isPending ? (
        <Loading />
      ) : null}
      <div className="toolbar">
        <FilterSelect
          label={t("cmReaderFilter")}
          value={which}
          onChange={(event) => {
            setWhich(event.target.value);
            setPage(1);
          }}
          options={[
            { value: "all", label: t("all") },
            { value: "read", label: t("cmRead") },
            { value: "unread", label: t("unread") },
            ...(requiresAck
              ? [
                  { value: "acknowledged", label: t("cmAcknowledged") },
                  { value: "unacknowledged", label: t("cmNotAcknowledged") },
                ]
              : []),
          ]}
        />
      </div>
      <div className="table-wrap" role="region" aria-label={t("cmReaders")} tabIndex={0}>
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">{t("name")}</th>
              <th scope="col">{t("department")}</th>
              <th scope="col">{t("cmRead")}</th>
              {requiresAck ? <th scope="col">{t("cmAcknowledged")}</th> : null}
            </tr>
          </thead>
          <tbody>
            {(readers.data?.results ?? []).map((r) => (
              <tr key={r.id}>
                <th scope="row">{r.name}</th>
                <td>{r.department ?? "—"}</td>
                <td>{r.read_at ? formatDateTime(r.read_at) : "—"}</td>
                {requiresAck ? (
                  <td>{r.acknowledged_at ? formatDateTime(r.acknowledged_at) : "—"}</td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {readers.data && readers.data.count > PAGE_SIZE ? (
        <Pager page={page} pageSize={PAGE_SIZE} count={readers.data.count} onPage={setPage} />
      ) : null}
    </SectionCard>
  );
}

function PublishDialog({
  open,
  detail,
  onClose,
}: {
  open: boolean;
  detail: AnnouncementDetail;
  onClose: () => void;
}) {
  const zone = useOrgZone();
  const refresh = useRefresh();
  const toast = useToast();
  const [mode, setMode] = useState("now");
  const [when, setWhen] = useState("");
  const publish = useMutation({
    mutationFn: () =>
      call(
        announcementsPublish({
          path: { announcement_id: detail.id },
          body: mode === "later" ? { publish_at: localToIso(when, zone) } : {},
        }),
      ),
    onSuccess: async () => {
      await refresh();
      toast(mode === "later" ? t("cmScheduledToast") : t("cmPublishedToast"));
      onClose();
    },
  });
  return (
    <Modal open={open} title={t("cmPublishTitle")} onClose={onClose}>
      <p className="dialog-text">{t("cmPublishBody")}</p>
      <Segmented
        label={t("cmPublishWhen")}
        name="publish-when"
        value={mode}
        onChange={setMode}
        options={[
          { value: "now", label: t("cmPublishNow") },
          { value: "later", label: t("cmSchedule") },
        ]}
      />
      {mode === "later" ? (
        <TextField
          label={t("cmPublishAt", { zone })}
          type="datetime-local"
          value={when}
          onChange={(event) => setWhen(event.target.value)}
          error={fieldError(publish.error, "publish_at")}
        />
      ) : null}
      <ErrorBanner error={publish.error} />
      <div className="dialog-actions">
        <Button onClick={onClose}>{t("cancel")}</Button>
        <Button
          kind="primary"
          icon={Send}
          busy={publish.isPending}
          disabled={mode === "later" && !when}
          onClick={() => publish.mutate()}
        >
          {mode === "later" ? t("cmSchedule") : t("cmPublish")}
        </Button>
      </div>
    </Modal>
  );
}

function targetsText(detail: AnnouncementDetail): string {
  if (detail.audience === "organization") return t("cmEveryone");
  return detail.targets.map((x) => x.name).join(", ");
}

export function AnnouncementPage() {
  const { id = "" } = useParams();
  const on = useCommOn().announcements;
  const navigate = useNavigate();
  const toast = useToast();
  const refresh = useRefresh();
  const [dialog, setDialog] = useState<"publish" | "archive" | "delete" | null>(null);
  const marked = useRef<string | null>(null);
  const detail = useQuery({
    enabled: on,
    queryKey: ["announcements", id],
    queryFn: () =>
      call(announcementsGet({ path: { announcement_id: id } })).then((r) =>
        as<AnnouncementDetail>(r),
      ),
  });
  const read = useMutation({
    mutationFn: () => call(announcementsMarkRead({ path: { announcement_id: id } })),
    onSuccess: refresh,
  });
  const a = detail.data;
  const needsRead = Boolean(a && a.status === "published" && !a.read);
  const readId = a?.id;
  const markRead = read.mutate;
  useEffect(() => {
    if (!needsRead || !readId || marked.current === readId) return;
    marked.current = readId;
    markRead();
  }, [needsRead, readId, markRead]);
  // Its notification in the bell counts as read too, whichever way the page was opened.
  const { me } = useSession();
  const bellOn = Boolean(
    me?.modules.some(
      (m) => m.key === "notifications" && m.features.includes("notifications.in-app"),
    ),
  );
  const queryClient = useQueryClient();
  const bellDone = useRef<string | null>(null);
  const isPublished = a?.status === "published";
  useEffect(() => {
    if (!bellOn || !readId || !isPublished || bellDone.current === readId) return;
    bellDone.current = readId;
    markNotificationsReadForLink(`/announcements/${readId}`)
      .then((changed) =>
        changed ? queryClient.invalidateQueries({ queryKey: ["notifications"] }) : undefined,
      )
      .catch(() => undefined);
  }, [bellOn, readId, isPublished, queryClient]);
  const acknowledge = useMutation({
    mutationFn: () => call(announcementsAcknowledge({ path: { announcement_id: id } })),
    onSuccess: async () => {
      await refresh();
      toast(t("cmAcknowledgedToast"));
    },
  });
  const act = useMutation({
    mutationFn: async (kind: "unschedule" | "archive" | "delete"): Promise<void> => {
      if (kind === "unschedule")
        await call(announcementsUnschedule({ path: { announcement_id: id } }));
      else if (kind === "archive")
        await call(announcementsArchive({ path: { announcement_id: id } }));
      else await call(announcementsDelete({ path: { announcement_id: id } }));
    },
    onSuccess: async (_, kind) => {
      await refresh();
      setDialog(null);
      if (kind === "delete") {
        toast(t("cmDeletedToast"));
        navigate("/announcements");
      } else toast(kind === "archive" ? t("cmArchivedToast") : t("cmUnscheduledToast"));
    },
  });
  if (!on) return <NotFound />;
  if (detail.isPending) return <Loading />;
  if (detail.error instanceof ApiError && detail.error.status === 404) return <NotFound />;
  if (!a) return <ErrorBanner error={detail.error} />;
  const actions = (
    <>
      {a.can_edit ? <ButtonLink to={`/announcements/${a.id}/edit`}>{t("edit")}</ButtonLink> : null}
      {a.can_unschedule ? (
        <Button onClick={() => act.mutate("unschedule")} busy={act.isPending}>
          {t("cmUnschedule")}
        </Button>
      ) : null}
      {a.can_archive ? (
        <Button icon={Archive} onClick={() => setDialog("archive")}>
          {t("cmArchive")}
        </Button>
      ) : null}
      {a.can_delete ? (
        <Button kind="danger" onClick={() => setDialog("delete")}>
          {t("delete")}
        </Button>
      ) : null}
      {a.can_publish ? (
        <Button kind="primary" icon={Send} onClick={() => setDialog("publish")}>
          {t("cmPublish")}
        </Button>
      ) : null}
    </>
  );
  return (
    <Page
      title={a.title}
      back={{ to: "/announcements", label: t("cmAnnouncements") }}
      actions={actions}
    >
      <ErrorBanner error={act.error ?? acknowledge.error} />
      <div className="ann-head">
        <StatusPill tone={STATUS_TONE[a.status]}>{t(`cmAnnStatus.${a.status}`)}</StatusPill>
        {a.pinned ? (
          <Chip icon={Pin} tone="primary">
            {t("cmPinned")}
          </Chip>
        ) : null}
        {a.is_expired ? <Chip>{t("cmExpired")}</Chip> : null}
      </div>
      <SectionCard>
        <TextBlocks text={a.body} />
        <FileList files={a.attachments} />
      </SectionCard>
      {a.requires_acknowledgement && a.status === "published" ? (
        <SectionCard>
          {a.acknowledged ? (
            <p className="ann-ack-done" role="status">
              <Check size={18} aria-hidden="true" />
              {t("cmYouAcknowledged", { time: formatDateTime(a.acknowledged_at) })}
            </p>
          ) : (
            <div className="ann-ack">
              <p>{t("cmAckAsked")}</p>
              <Button
                kind="primary"
                icon={Check}
                busy={acknowledge.isPending}
                onClick={() => acknowledge.mutate()}
              >
                {t("cmAcknowledge")}
              </Button>
            </div>
          )}
        </SectionCard>
      ) : null}
      <SectionCard title={t("cmDetails")}>
        <DetailList
          rows={[
            { label: t("cmAuthor"), value: a.author?.name },
            { label: t("cmAudience"), value: targetsText(a) },
            {
              label: t("cmPublishedAt"),
              value: a.published_at ? formatDateTime(a.published_at) : "",
            },
            {
              label: t("cmScheduledFor"),
              value: a.status === "scheduled" && a.publish_at ? formatDateTime(a.publish_at) : "",
            },
            { label: t("cmExpires"), value: a.expires_at ? formatDateTime(a.expires_at) : "" },
            {
              label: t("cmNotified"),
              value: a.status === "published" && a.can_edit ? String(a.notified) : "",
            },
          ]}
        />
      </SectionCard>
      {a.can_see_report ? <ReadReport id={a.id} requiresAck={a.requires_acknowledgement} /> : null}
      <PublishDialog open={dialog === "publish"} detail={a} onClose={() => setDialog(null)} />
      <ConfirmDialog
        open={dialog === "archive"}
        title={t("cmArchiveTitle")}
        body={t("cmArchiveBody")}
        confirmLabel={t("cmArchive")}
        busy={act.isPending}
        onConfirm={() => act.mutate("archive")}
        onCancel={() => setDialog(null)}
      />
      <ConfirmDialog
        open={dialog === "delete"}
        title={t("cmDeleteDraftTitle")}
        body={t("cmDeleteDraftBody")}
        confirmLabel={t("delete")}
        danger
        busy={act.isPending}
        onConfirm={() => act.mutate("delete")}
        onCancel={() => setDialog(null)}
      />
    </Page>
  );
}

// --- writing ---------------------------------------------------------------------------------------

type Picked = Record<AnnouncementTarget["kind"], Choice[]>;

function pickedFrom(targets: AnnouncementTarget[]): Picked {
  const out: Picked = { department: [], branch: [], role: [], user: [] };
  for (const x of targets) out[x.kind].push({ id: x.id, name: x.name });
  return out;
}

function AttachmentsEditor({ detail }: { detail: AnnouncementDetail }) {
  const refresh = useRefresh();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const remove = useMutation({
    mutationFn: (fileId: string) =>
      call(
        announcementsAttachmentsRemove({ path: { announcement_id: detail.id, file_id: fileId } }),
      ),
    onSuccess: refresh,
  });
  async function add(chosen: File | undefined) {
    if (!chosen) return;
    setError(null);
    setBusy(true);
    try {
      const saved = await call(
        filesUpload({
          body: { file: chosen as unknown as string, purpose: "announcements.attachment" },
        }),
      );
      await call(
        announcementsAttachmentsAdd({
          path: { announcement_id: detail.id },
          body: { file_id: saved.id },
        }),
      );
      await refresh();
    } catch (problem) {
      setError(problem instanceof ApiError ? problem.text : t("error.UNKNOWN"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="field">
      <label htmlFor="ann-file">{t("attachments")}</label>
      {detail.attachments.length > 0 ? (
        <ul className="attachment-list" aria-label={t("attachments")}>
          {detail.attachments.map((file) => (
            <li key={file.id} className="attached">
              <Paperclip size={14} aria-hidden="true" />
              <span>{file.name}</span>
              <Button
                icon={X}
                aria-label={t("cmRemoveName", { name: file.name })}
                onClick={() => remove.mutate(file.id)}
              />
            </li>
          ))}
        </ul>
      ) : null}
      <input
        id="ann-file"
        type="file"
        disabled={busy}
        onChange={(event) => {
          void add(event.target.files?.[0]);
          event.target.value = "";
        }}
      />
      {busy ? <small className="muted">{t("uploading")}</small> : null}
      {error ? (
        <small className="field-error" role="alert">
          {error}
        </small>
      ) : null}
    </div>
  );
}

function Editor({ existing }: { existing: AnnouncementDetail | null }) {
  const formGuard = useFormGuard();
  const { me } = useSession();
  const zone = useOrgZone();
  const navigate = useNavigate();
  const toast = useToast();
  const refresh = useRefresh();
  const live = existing?.status === "published";
  const [title, setTitle] = useState(existing?.title ?? "");
  const [body, setBody] = useState(existing?.body ?? "");
  const everywhere = canEverywhere(me, "announcements.announcement.publish");
  const [audience, setAudience] = useState<string>(
    existing?.audience ?? (everywhere ? "organization" : "targeted"),
  );
  const [picked, setPicked] = useState<Picked>(pickedFrom(existing?.targets ?? []));
  const [pinned, setPinned] = useState(existing?.pinned ?? false);
  const [ack, setAck] = useState(existing?.requires_acknowledgement ?? false);
  const [expires, setExpires] = useState(isoToLocal(existing?.expires_at, zone));
  const [mode, setMode] = useState("now");
  const [when, setWhen] = useState("");
  const departments = useDepartments();
  const branches = useBranches();
  const rolesAllowed = everywhere && can(me, "accounts.role.view");
  const roles = useRoles(rolesAllowed);
  const peopleAllowed = can(me, "people.employee.view");

  const save = useMutation({
    mutationFn: async (publish: boolean) => {
      const payload = {
        title,
        body,
        pinned,
        expires_at: expires ? localToIso(expires, zone) : null,
        ...(live
          ? {}
          : {
              audience: audience as "organization" | "targeted",
              requires_acknowledgement: ack,
              targets:
                audience === "targeted"
                  ? (Object.entries(picked) as [AnnouncementTarget["kind"], Choice[]][]).flatMap(
                      ([kind, items]) => items.map((x) => ({ kind, id: x.id })),
                    )
                  : [],
            }),
      };
      const saved = existing
        ? await call(announcementsUpdate({ path: { announcement_id: existing.id }, body: payload }))
        : await call(announcementsCreate({ body: payload }));
      const made = as<AnnouncementDetail>(saved);
      if (publish)
        await call(
          announcementsPublish({
            path: { announcement_id: made.id },
            body: mode === "later" ? { publish_at: localToIso(when, zone) } : {},
          }),
        );
      return { made, publish };
    },
    onSuccess: async ({ made, publish }) => {
      await refresh();
      toast(
        publish
          ? mode === "later"
            ? t("cmScheduledToast")
            : t("cmPublishedToast")
          : t("cmDraftSaved"),
      );
      navigate(publish || live ? `/announcements/${made.id}` : `/announcements/${made.id}/edit`);
    },
  });

  function add(kind: AnnouncementTarget["kind"], choice: Choice) {
    setPicked((current) =>
      current[kind].some((x) => x.id === choice.id)
        ? current
        : { ...current, [kind]: [...current[kind], choice] },
    );
  }
  function drop(kind: AnnouncementTarget["kind"], id: string) {
    setPicked((current) => ({ ...current, [kind]: current[kind].filter((x) => x.id !== id) }));
  }
  const taken = (kind: AnnouncementTarget["kind"]) => new Set(picked[kind].map((x) => x.id));
  const nothingChosen =
    audience === "targeted" && Object.values(picked).every((x) => x.length === 0);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!formGuard.check([[!!title.trim(), t("needTitle")]])) return;
    save.mutate(false);
  }
  const unlocked = !live;
  return (
    <Page
      title={existing ? t("cmEditAnnouncement") : t("cmNewAnnouncement")}
      back={{ to: existing ? `/announcements/${existing.id}` : "/announcements", label: t("back") }}
    >
      <form className="form-stack cm-form" onSubmit={submit} noValidate>
        <ErrorBanner error={save.error} />
        <TextField
          label={t("cmTitle")}
          value={title}
          maxLength={200}
          onChange={(event) => setTitle(event.target.value)}
          error={fieldError(save.error, "title")}
          required
        />
        <TextArea
          label={t("cmText")}
          value={body}
          rows={9}
          maxLength={10000}
          hint={t("cmTextHint")}
          onChange={(event) => setBody(event.target.value)}
          error={fieldError(save.error, "body")}
        />
        <SectionCard title={t("cmAudience")} description={live ? t("cmAudienceFixed") : undefined}>
          {everywhere ? (
            <Segmented
              label={t("cmAudience")}
              name="ann-audience"
              value={audience}
              onChange={unlocked ? setAudience : () => undefined}
              options={[
                { value: "organization", label: t("cmEveryone") },
                { value: "targeted", label: t("cmSelected") },
              ]}
            />
          ) : null}
          {audience === "targeted" ? (
            <div className="cm-audience">
              <Combobox
                label={t("cmAddDepartment")}
                options={(departments.data ?? [])
                  .filter((d) => !taken("department").has(d.id))
                  .map((d) => ({ value: d.id, label: d.name }))}
                value=""
                onChange={(id) => {
                  const d = departments.data?.find((x) => x.id === id);
                  if (d && unlocked) add("department", { id: d.id, name: d.name });
                }}
                disabled={!unlocked}
                placeholder={t("choose")}
              />
              <ChipList
                label={t("cmChosenDepartments")}
                items={picked.department}
                onRemove={(id) => drop("department", id)}
                onRestore={(item) => add("department", item)}
                disabled={!unlocked}
              />
              <Combobox
                label={t("cmAddBranch")}
                options={(branches.data ?? [])
                  .filter((b) => !taken("branch").has(b.id))
                  .map((b) => ({ value: b.id, label: b.name }))}
                value=""
                onChange={(id) => {
                  const b = branches.data?.find((x) => x.id === id);
                  if (b && unlocked) add("branch", { id: b.id, name: b.name });
                }}
                disabled={!unlocked}
                placeholder={t("choose")}
              />
              <ChipList
                label={t("cmChosenBranches")}
                items={picked.branch}
                onRemove={(id) => drop("branch", id)}
                onRestore={(item) => add("branch", item)}
                disabled={!unlocked}
              />
              {rolesAllowed ? (
                <>
                  <Combobox
                    label={t("cmAddAccessLevel")}
                    options={(roles.data ?? [])
                      .filter((r) => !taken("role").has(r.id))
                      .map((r) => ({ value: r.id, label: r.name }))}
                    value=""
                    onChange={(id) => {
                      const r = roles.data?.find((x) => x.id === id);
                      if (r && unlocked) add("role", { id: r.id, name: r.name });
                    }}
                    disabled={!unlocked}
                    placeholder={t("choose")}
                  />
                  <ChipList
                    label={t("cmChosenAccessLevels")}
                    items={picked.role}
                    onRemove={(id) => drop("role", id)}
                    onRestore={(item) => add("role", item)}
                    disabled={!unlocked}
                  />
                </>
              ) : null}
              {peopleAllowed ? (
                <>
                  <PersonPicker
                    label={t("cmAddPerson")}
                    source="employees"
                    exclude={taken("user")}
                    enabled={unlocked}
                    onPick={(p) => unlocked && add("user", { id: p.id, name: p.name })}
                  />
                  <ChipList
                    label={t("cmChosenPeople")}
                    items={picked.user}
                    onRemove={(id) => drop("user", id)}
                    onRestore={(item) => add("user", item)}
                    disabled={!unlocked}
                  />
                </>
              ) : null}
              {nothingChosen ? <small className="field-hint">{t("cmChooseAudience")}</small> : null}
              {fieldError(save.error, "targets") ? (
                <small className="field-error">{fieldError(save.error, "targets")}</small>
              ) : null}
            </div>
          ) : (
            <p className="muted">{t("cmEveryoneBody")}</p>
          )}
        </SectionCard>
        <SectionCard title={t("cmOptions")}>
          <Switch
            label={t("cmPinIt")}
            checked={pinned}
            onChange={(event) => setPinned(event.target.checked)}
          />
          <Switch
            label={t("cmRequireAck")}
            checked={ack}
            disabled={!unlocked}
            onChange={(event) => setAck(event.target.checked)}
          />
          <TextField
            label={t("cmExpiresField", { zone })}
            type="datetime-local"
            value={expires}
            hint={t("cmExpiresHint")}
            onChange={(event) => setExpires(event.target.value)}
            error={fieldError(save.error, "expires_at")}
          />
        </SectionCard>
        {existing ? (
          <AttachmentsEditor detail={existing} />
        ) : (
          <p className="muted">{t("cmAttachAfterSave")}</p>
        )}
        {!live ? (
          <SectionCard title={t("cmPublishWhen")}>
            <Segmented
              label={t("cmPublishWhen")}
              name="editor-publish-when"
              value={mode}
              onChange={setMode}
              options={[
                { value: "now", label: t("cmPublishNow") },
                { value: "later", label: t("cmSchedule") },
              ]}
            />
            {mode === "later" ? (
              <TextField
                label={t("cmPublishAt", { zone })}
                type="datetime-local"
                value={when}
                onChange={(event) => setWhen(event.target.value)}
                error={fieldError(save.error, "publish_at")}
              />
            ) : null}
          </SectionCard>
        ) : null}
        <div className="form-actions form-actions-end">
          <ButtonLink to={existing ? `/announcements/${existing.id}` : "/announcements"}>
            {t("cancel")}
          </ButtonLink>
          <FormProblem problem={formGuard.problem} />
          <Button type="submit" busy={save.isPending && !save.variables}>
            {live ? t("save") : t("cmSaveDraft")}
          </Button>
          {!live ? (
            <Button
              kind="primary"
              icon={Send}
              busy={save.isPending && Boolean(save.variables)}
              disabled={
                save.isPending ||
                !title.trim() ||
                !body.trim() ||
                nothingChosen ||
                (mode === "later" && !when)
              }
              onClick={() => save.mutate(true)}
            >
              {mode === "later" ? t("cmSchedule") : t("cmPublish")}
            </Button>
          ) : null}
        </div>
      </form>
    </Page>
  );
}

export function AnnouncementEditor() {
  const { id } = useParams();
  const { me } = useSession();
  const on = useCommOn().announcements;
  const detail = useQuery({
    enabled: on && Boolean(id),
    queryKey: ["announcements", id],
    queryFn: () =>
      call(announcementsGet({ path: { announcement_id: id ?? "" } })).then((r) =>
        as<AnnouncementDetail>(r),
      ),
  });
  if (!on) return <NotFound />;
  if (!id) return mayWriteAnnouncements(me) ? <Editor existing={null} /> : <NotFound />;
  if (detail.isPending) return <Loading />;
  if (!detail.data) return <NotFound />;
  if (!detail.data.can_edit) return <NotFound />;
  return <Editor key={detail.data.id} existing={detail.data} />;
}
