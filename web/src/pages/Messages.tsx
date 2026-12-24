import { useQueryPage } from "../queryState";
import {
  filesUpload,
  messagingConversationsArchive,
  messagingConversationsCreate,
  messagingConversationsGet,
  messagingConversationsLeave,
  messagingConversationsList,
  messagingConversationsRead,
  messagingConversationsUpdate,
  messagingMembersAdd,
  messagingMembersRemove,
  messagingMembersUpdate,
  messagingMessagesDelete,
  messagingMessagesEdit,
  messagingMessagesHistory,
  messagingMessagesList,
  messagingMessagesRemove,
  messagingMessagesReport,
  messagingMessagesSend,
  messagingReportsDismiss,
  messagingReportsList,
  messagingSearch,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BellOff,
  Flag,
  History,
  MessageSquare,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Reply,
  Send,
  Settings,
  Trash2,
  Users,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { Link, useNavigate, useParams } from "react-router";

import { ApiError, call } from "../api";
import { Avatar } from "../components/Avatar";
import { ChipList, FileList, PersonPicker } from "../components/CommBits";
import { ConfirmDialog, Modal } from "../components/Dialog";
import { TextArea } from "../components/LeaveBits";
import { Menu, MenuItem } from "../components/Menu";
import { useToast } from "../components/Toast";
import {
  Button,
  ButtonLink,
  EmptyState,
  ErrorBanner,
  Loading,
  Page,
  Pager,
  SearchField,
  SectionCard,
  Switch,
  TextField,
  fieldError,
} from "../components/ui";
import {
  as,
  groupsOn,
  LIST_POLL_HIDDEN_MS,
  LIST_POLL_MS,
  THREAD_POLL_HIDDEN_MS,
  THREAD_POLL_MS,
  useCommOn,
  usePageVisible,
  usePollInterval,
  type ChatMessage,
  type ConversationDetail,
  type ConversationList,
  type ConversationRow,
  type MessageHit,
  type MessagePage,
  type Page as Paged,
} from "../commData";
import { formatDateTime, relativeTime } from "../format";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { NotFound } from "./Status";

const MAX_FILES = 5;

function useRefreshMessaging() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ["messaging"] });
}

// --- the conversation list -------------------------------------------------------------------------

function snippet(row: ConversationRow): string {
  const last = row.last_message;
  if (!last) return t("cmNoMessagesYet");
  if (last.removed_by_moderator) return t("cmRemovedByModerator");
  if (last.deleted) return t("cmMessageDeleted");
  const text = last.body.replace(/\s+/g, " ").trim() || t("cmAttachmentSent");
  return last.mine ? t("cmYouSaid", { text }) : text;
}

function ConversationItem({ row, current }: { row: ConversationRow; current: boolean }) {
  return (
    <li>
      <Link
        to={`/messaging/${row.id}`}
        className={`msg-row${current ? " msg-row-current" : ""}${row.unread ? " msg-row-unread" : ""}`}
        aria-current={current ? "page" : undefined}
      >
        {row.kind === "group" ? (
          <span className="avatar avatar-40 tint-1 msg-group-avatar" aria-hidden="true">
            <Users size={18} />
          </span>
        ) : (
          <Avatar name={row.title} seed={row.peer?.id} size={40} />
        )}
        <span className="msg-row-text">
          <span className="msg-row-top">
            <span className="msg-row-title">{row.title || t("cmConversation")}</span>
            <time className="msg-row-time" dateTime={row.last_activity_at}>
              {relativeTime(row.last_activity_at)}
            </time>
          </span>
          <span className="msg-row-bottom">
            <span className="msg-row-snippet">{snippet(row)}</span>
            {row.muted ? (
              <BellOff size={14} aria-label={t("cmMuted")} className="msg-muted-icon" />
            ) : null}
            {row.unread > 0 ? (
              <span
                className="nav-badge msg-unread"
                aria-label={t("cmUnreadCount", { count: row.unread })}
              >
                {row.unread > 99 ? "99+" : row.unread}
              </span>
            ) : null}
          </span>
        </span>
      </Link>
    </li>
  );
}

function SearchResults({ q }: { q: string }) {
  const [page, setPage] = useQueryPage();
  const hits = useQuery({
    queryKey: ["messaging", "search", q, page],
    queryFn: () =>
      call(messagingSearch({ query: { q, page, page_size: 20 } })).then((r) =>
        as<Paged<MessageHit>>(r),
      ),
  });
  if (hits.isPending) return <Loading />;
  const rows = hits.data?.results ?? [];
  if (rows.length === 0) return <p className="muted msg-empty-note">{t("cmNoMessagesFound")}</p>;
  return (
    <>
      <ul className="msg-rows" aria-label={t("cmSearchResults")}>
        {rows.map((hit) => (
          <li key={hit.id}>
            <Link to={`/messaging/${hit.conversation.id}`} className="msg-row">
              <Avatar name={hit.sender?.name ?? "?"} seed={hit.sender?.id} size={40} />
              <span className="msg-row-text">
                <span className="msg-row-top">
                  <span className="msg-row-title">
                    {hit.conversation.title || hit.sender?.name}
                  </span>
                  <time className="msg-row-time" dateTime={hit.created_at}>
                    {relativeTime(hit.created_at)}
                  </time>
                </span>
                <span className="msg-row-snippet">{hit.body}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {hits.data && hits.data.count > 20 ? (
        <Pager page={page} pageSize={20} count={hits.data.count} onPage={setPage} />
      ) : null}
    </>
  );
}

function ConversationPane({ currentId }: { currentId: string | undefined }) {
  const interval = usePollInterval(LIST_POLL_MS, LIST_POLL_HIDDEN_MS);
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const list = useQuery({
    queryKey: ["messaging", "conversations"],
    queryFn: () => call(messagingConversationsList()).then((r) => as<ConversationList>(r)),
    refetchInterval: interval,
    refetchOnWindowFocus: "always",
    staleTime: 0,
  });
  useEffect(() => {
    const timer = window.setTimeout(() => setQ(text.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [text]);
  const rows = list.data?.results ?? [];
  return (
    <aside className="msg-list" aria-label={t("cmConversations")}>
      <SearchField
        label={t("cmSearchMessages")}
        placeholder={t("cmSearchMessages")}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <ErrorBanner error={list.error} />
      {q.length >= 2 ? (
        <SearchResults q={q} />
      ) : list.isPending ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={MessageSquare}
          title={t("cmNoConversations")}
          body={t("cmNoConversationsBody")}
        />
      ) : (
        <ul className="msg-rows">
          {rows.map((row) => (
            <ConversationItem key={row.id} row={row} current={row.id === currentId} />
          ))}
        </ul>
      )}
    </aside>
  );
}

// --- one conversation ------------------------------------------------------------------------------

/** The messages of a conversation, kept up to date by asking for what changed after a cursor. */
export function useThread(id: string) {
  const interval = usePollInterval(THREAD_POLL_MS, THREAD_POLL_HIDDEN_MS);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const cursor = useRef(0);
  const first = useRef(0);
  const busy = useRef(false);

  const merge = useCallback((incoming: ChatMessage[]) => {
    setMessages((current) => {
      const byId = new Map(current.map((m) => [m.id, m] as const));
      for (const m of incoming) {
        // A change to a message older than what is shown is ignored until it is loaded.
        if (!byId.has(m.id) && first.current > 0 && m.seq < first.current) continue;
        byId.set(m.id, m);
      }
      return [...byId.values()].sort((a, b) => a.seq - b.seq);
    });
  }, []);

  useEffect(() => {
    let alive = true;
    call(messagingMessagesList({ path: { conversation_id: id }, query: { limit: 50 } }))
      .then((r) => {
        if (!alive) return;
        const page = as<MessagePage>(r);
        cursor.current = page.cursor;
        first.current = page.results[0]?.seq ?? 0;
        setMessages(page.results);
        setHasMore(page.has_more);
        setLoaded(true);
      })
      .catch((problem) => alive && setError(problem));
    return () => {
      alive = false;
    };
  }, [id]);

  const poll = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      for (let round = 0; round < 5; round += 1) {
        const r = as<MessagePage>(
          await call(
            messagingMessagesList({
              path: { conversation_id: id },
              query: { changed_since: cursor.current || undefined, limit: 100 },
            }),
          ),
        );
        if (r.results.length > 0) {
          merge(r.results);
          cursor.current = Math.max(cursor.current, r.cursor);
        }
        if (!r.has_more) break;
      }
    } catch (problem) {
      setError(problem);
    } finally {
      busy.current = false;
    }
  }, [id, merge]);

  useEffect(() => {
    if (!loaded) return;
    const timer = window.setInterval(() => void poll(), interval);
    return () => window.clearInterval(timer);
  }, [loaded, interval, poll]);

  const older = useCallback(async () => {
    const oldest = first.current;
    const top = messages[0];
    if (!top || oldest === 0) return;
    const r = as<MessagePage>(
      await call(
        messagingMessagesList({
          path: { conversation_id: id },
          query: { before: top.id, limit: 50 },
        }),
      ),
    );
    first.current = r.results[0]?.seq ?? first.current;
    setHasMore(r.has_more);
    setMessages((current) => {
      const byId = new Map(current.map((m) => [m.id, m] as const));
      for (const m of r.results) if (!byId.has(m.id)) byId.set(m.id, m);
      return [...byId.values()].sort((a, b) => a.seq - b.seq);
    });
  }, [id, messages]);

  return { messages, hasMore, loaded, error, merge, poll, older };
}

function MessageView({
  message,
  onReply,
  onEdit,
  onDelete,
  onReport,
  onHistory,
  editing,
  onSaveEdit,
  onCancelEdit,
  canSend,
}: {
  message: ChatMessage;
  onReply: (m: ChatMessage) => void;
  onEdit: (m: ChatMessage) => void;
  onDelete: (m: ChatMessage) => void;
  onReport: (m: ChatMessage) => void;
  onHistory: (m: ChatMessage) => void;
  editing: boolean;
  onSaveEdit: (m: ChatMessage, text: string) => Promise<void>;
  onCancelEdit: () => void;
  canSend: boolean;
}) {
  const [draft, setDraft] = useState(message.body);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<unknown>(null);
  const gone = message.deleted || message.removed_by_moderator;
  const name = message.mine ? t("cmYou") : (message.sender?.name ?? "");
  return (
    <li className={`msg${message.mine ? " msg-mine" : ""}`} id={`msg-${message.id}`}>
      {message.mine ? null : <Avatar name={name} seed={message.sender?.id} size={32} />}
      <div className="msg-bubble">
        <div className="msg-head">
          <span className="msg-author">{name}</span>
          <time dateTime={message.created_at} title={formatDateTime(message.created_at)}>
            {formatDateTime(message.created_at)}
          </time>
          {message.edited_at && !gone ? <span className="muted">{t("cmEdited")}</span> : null}
        </div>
        {message.reply_to ? (
          <blockquote className="msg-quote">
            <span className="msg-quote-name">{message.reply_to.sender?.name}</span>
            <span>
              {message.reply_to.unavailable
                ? t("cmReplyUnavailable")
                : message.reply_to.deleted
                  ? t("cmMessageDeleted")
                  : message.reply_to.excerpt}
            </span>
          </blockquote>
        ) : null}
        {gone ? (
          <p className="msg-body msg-gone">
            {message.removed_by_moderator ? t("cmRemovedByModerator") : t("cmMessageDeleted")}
          </p>
        ) : editing ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              setSaving(true);
              onSaveEdit(message, draft)
                .catch(setProblem)
                .finally(() => setSaving(false));
            }}
          >
            <TextArea
              label={t("cmEditMessage")}
              value={draft}
              rows={3}
              onChange={(event) => setDraft(event.target.value)}
              error={fieldError(problem, "body")}
            />
            <div className="form-actions">
              <Button onClick={onCancelEdit}>{t("cancel")}</Button>
              <Button type="submit" kind="primary" busy={saving} disabled={!draft.trim()}>
                {t("save")}
              </Button>
            </div>
          </form>
        ) : (
          <>
            {message.body ? <p className="msg-body">{message.body}</p> : null}
            <FileList files={message.attachments} />
          </>
        )}
      </div>
      {gone || editing ? null : (
        <Menu
          label={t("cmMessageActions")}
          trigger={<MoreHorizontal size={16} aria-hidden="true" />}
          triggerClassName="icon-button icon-button-small msg-actions"
        >
          {canSend ? (
            <MenuItem icon={Reply} onSelect={() => onReply(message)}>
              {t("cmReply")}
            </MenuItem>
          ) : null}
          {message.mine ? (
            <>
              {message.body ? (
                <MenuItem icon={Pencil} onSelect={() => onEdit(message)}>
                  {t("edit")}
                </MenuItem>
              ) : null}
              {message.edited_at ? (
                <MenuItem icon={History} onSelect={() => onHistory(message)}>
                  {t("cmEditHistory")}
                </MenuItem>
              ) : null}
              <MenuItem icon={Trash2} danger onSelect={() => onDelete(message)}>
                {t("delete")}
              </MenuItem>
            </>
          ) : (
            <MenuItem icon={Flag} onSelect={() => onReport(message)}>
              {t("cmReport")}
            </MenuItem>
          )}
        </Menu>
      )}
    </li>
  );
}

type Chosen = { id: string; name: string; size: number };

function Composer({
  conversationId,
  canSend,
  reply,
  onCancelReply,
  onSent,
}: {
  conversationId: string;
  canSend: boolean;
  reply: ChatMessage | null;
  onCancelReply: () => void;
  onSent: (m: ChatMessage) => void;
}) {
  const [text, setText] = useState("");
  const [files, setFiles] = useState<Chosen[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const refresh = useRefreshMessaging();
  const send = useMutation({
    mutationFn: () =>
      call(
        messagingMessagesSend({
          path: { conversation_id: conversationId },
          body: {
            body: text.trim(),
            reply_to_id: reply?.id ?? null,
            file_ids: files.map((f) => f.id),
          },
        }),
      ).then((r) => as<ChatMessage>(r)),
    onSuccess: async (message) => {
      setText("");
      setFiles([]);
      onCancelReply();
      onSent(message);
      await refresh();
    },
  });
  async function upload(chosen: File | undefined) {
    if (!chosen) return;
    setUploadError(null);
    setUploading(true);
    try {
      const saved = await call(
        filesUpload({
          body: { file: chosen as unknown as string, purpose: "messaging.attachment" },
        }),
      );
      setFiles((all) => [...all, { id: saved.id, name: saved.name, size: saved.size }]);
    } catch (problem) {
      setUploadError(problem instanceof ApiError ? problem.text : t("error.UNKNOWN"));
    } finally {
      setUploading(false);
    }
  }
  function submit(event?: FormEvent) {
    event?.preventDefault();
    if (send.isPending || uploading || (!text.trim() && files.length === 0)) return;
    send.mutate();
  }
  function onKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  }
  if (!canSend) return <p className="muted msg-archived">{t("cmArchivedNote")}</p>;
  return (
    <form className="msg-composer" onSubmit={submit}>
      {reply ? (
        <div className="msg-replying">
          <span>
            {t("cmReplyingTo", { name: reply.sender?.name ?? "" })}
            <span className="muted"> {reply.body.slice(0, 80)}</span>
          </span>
          <Button icon={X} aria-label={t("cmCancelReply")} onClick={onCancelReply} />
        </div>
      ) : null}
      <ErrorBanner error={send.error} />
      {files.length > 0 ? (
        <ul className="attachment-list" aria-label={t("attachments")}>
          {files.map((f) => (
            <li key={f.id} className="attached">
              <Paperclip size={14} aria-hidden="true" />
              <span>{f.name}</span>
              <Button
                icon={X}
                aria-label={t("cmRemoveName", { name: f.name })}
                onClick={() => setFiles((all) => all.filter((x) => x.id !== f.id))}
              />
            </li>
          ))}
        </ul>
      ) : null}
      {uploadError ? (
        <small className="field-error" role="alert">
          {uploadError}
        </small>
      ) : null}
      <div className="msg-composer-row">
        <label className="msg-attach icon-button" title={t("cmAttachFile")}>
          <Paperclip size={18} aria-hidden="true" />
          <span className="sr-only">{t("cmAttachFile")}</span>
          <input
            type="file"
            className="sr-only"
            disabled={uploading || files.length >= MAX_FILES}
            onChange={(event) => {
              void upload(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
        </label>
        <div className="msg-input field">
          <label htmlFor="msg-text" className="sr-only">
            {t("cmMessage")}
          </label>
          <textarea
            id="msg-text"
            rows={2}
            value={text}
            maxLength={5000}
            placeholder={t("cmWriteMessage")}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={onKey}
          />
        </div>
        <Button
          type="submit"
          kind="primary"
          icon={Send}
          busy={send.isPending}
          disabled={uploading || (!text.trim() && files.length === 0)}
        >
          {t("cmSend")}
        </Button>
      </div>
    </form>
  );
}

function MembersDialog({
  open,
  detail,
  onClose,
}: {
  open: boolean;
  detail: ConversationDetail;
  onClose: () => void;
}) {
  const { me } = useSession();
  const navigate = useNavigate();
  const toast = useToast();
  const refresh = useRefreshMessaging();
  const [title, setTitle] = useState(detail.title);
  const [confirm, setConfirm] = useState<"leave" | "archive" | null>(null);
  const done = async () => {
    await refresh();
  };
  const rename = useMutation({
    mutationFn: () =>
      call(messagingConversationsUpdate({ path: { conversation_id: detail.id }, body: { title } })),
    onSuccess: async () => {
      await done();
      toast(t("cmRenamedToast"));
    },
  });
  const add = useMutation({
    mutationFn: (userId: string) =>
      call(
        messagingMembersAdd({ path: { conversation_id: detail.id }, body: { user_id: userId } }),
      ),
    onSuccess: done,
  });
  const remove = useMutation({
    mutationFn: (userId: string) =>
      call(messagingMembersRemove({ path: { conversation_id: detail.id, user_id: userId } })),
    onSuccess: done,
  });
  const role = useMutation({
    mutationFn: (vars: { userId: string; role: "member" | "admin" }) =>
      call(
        messagingMembersUpdate({
          path: { conversation_id: detail.id, user_id: vars.userId },
          body: { role: vars.role },
        }),
      ),
    onSuccess: done,
  });
  const leave = useMutation({
    mutationFn: () => call(messagingConversationsLeave({ path: { conversation_id: detail.id } })),
    onSuccess: async () => {
      await done();
      toast(t("cmLeftToast"));
      navigate("/messaging");
    },
  });
  const archive = useMutation({
    mutationFn: () => call(messagingConversationsArchive({ path: { conversation_id: detail.id } })),
    onSuccess: async () => {
      await done();
      setConfirm(null);
      onClose();
    },
  });
  const admin = detail.can_manage;
  const error =
    rename.error ?? add.error ?? remove.error ?? role.error ?? leave.error ?? archive.error;
  return (
    <>
      <Modal open={open} title={t("cmGroupSettings")} onClose={onClose} wide>
        <ErrorBanner error={error} />
        {admin ? (
          <form
            className="cm-inline-form"
            onSubmit={(event) => {
              event.preventDefault();
              rename.mutate();
            }}
          >
            <TextField
              label={t("cmGroupName")}
              value={title}
              maxLength={100}
              onChange={(event) => setTitle(event.target.value)}
              error={fieldError(rename.error, "title")}
            />
            <Button
              type="submit"
              busy={rename.isPending}
              disabled={!title.trim() || title === detail.title}
            >
              {t("save")}
            </Button>
          </form>
        ) : null}
        <h3 className="cm-subtitle">{t("cmMembers", { count: detail.members.length })}</h3>
        <ul className="cm-members" aria-label={t("cmMembersList")}>
          {detail.members.map((m) => (
            <li key={m.id} className="cm-member">
              <Avatar name={m.name} seed={m.id} size={32} />
              <span className="cm-member-name">
                {m.name}
                {m.id === me?.user.id ? <span className="muted"> ({t("cmYou")})</span> : null}
              </span>
              <span className="muted">{m.role === "admin" ? t("cmAdmin") : t("cmMember")}</span>
              {admin && m.id !== me?.user.id ? (
                <span className="cm-member-actions">
                  <Button
                    onClick={() =>
                      role.mutate({ userId: m.id, role: m.role === "admin" ? "member" : "admin" })
                    }
                  >
                    {m.role === "admin" ? t("cmMakeMember") : t("cmMakeAdmin")}
                    <span className="sr-only"> {m.name}</span>
                  </Button>
                  <Button kind="danger" onClick={() => remove.mutate(m.id)}>
                    {t("cmRemove")}
                    <span className="sr-only"> {m.name}</span>
                  </Button>
                </span>
              ) : null}
            </li>
          ))}
        </ul>
        {admin ? (
          <PersonPicker
            label={t("cmAddMember")}
            source="messaging"
            exclude={new Set(detail.members.map((m) => m.id))}
            onPick={(p) => add.mutate(p.id)}
          />
        ) : null}
        <div className="dialog-actions">
          {admin ? (
            <Button kind="danger" onClick={() => setConfirm("archive")}>
              {t("cmArchiveGroup")}
            </Button>
          ) : null}
          <Button onClick={() => setConfirm("leave")}>{t("cmLeaveGroup")}</Button>
          <Button kind="primary" onClick={onClose}>
            {t("close")}
          </Button>
        </div>
      </Modal>
      <ConfirmDialog
        open={confirm === "leave"}
        title={t("cmLeaveTitle")}
        body={t("cmLeaveBody")}
        confirmLabel={t("cmLeaveGroup")}
        busy={leave.isPending}
        onConfirm={() => leave.mutate()}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmDialog
        open={confirm === "archive"}
        title={t("cmArchiveGroupTitle")}
        body={t("cmArchiveGroupBody")}
        confirmLabel={t("cmArchiveGroup")}
        danger
        busy={archive.isPending}
        onConfirm={() => archive.mutate()}
        onCancel={() => setConfirm(null)}
      />
    </>
  );
}

function ReportDialog({ message, onClose }: { message: ChatMessage | null; onClose: () => void }) {
  const toast = useToast();
  const [reason, setReason] = useState("");
  const report = useMutation({
    mutationFn: () =>
      call(messagingMessagesReport({ path: { message_id: message?.id ?? "" }, body: { reason } })),
    onSuccess: () => {
      toast(t("cmReportedToast"));
      setReason("");
      onClose();
    },
  });
  return (
    <Modal open={Boolean(message)} title={t("cmReportTitle")} onClose={onClose}>
      <p className="dialog-text">{t("cmReportBody")}</p>
      <TextArea
        label={t("reason")}
        value={reason}
        maxLength={500}
        onChange={(event) => setReason(event.target.value)}
        error={fieldError(report.error, "reason")}
      />
      <ErrorBanner error={report.error} />
      <div className="dialog-actions">
        <Button onClick={onClose}>{t("cancel")}</Button>
        <Button
          kind="primary"
          busy={report.isPending}
          disabled={!reason.trim()}
          onClick={() => report.mutate()}
        >
          {t("cmReport")}
        </Button>
      </div>
    </Modal>
  );
}

function HistoryDialog({ message, onClose }: { message: ChatMessage | null; onClose: () => void }) {
  const history = useQuery({
    enabled: Boolean(message),
    queryKey: ["messaging", "history", message?.id],
    queryFn: () =>
      call(messagingMessagesHistory({ path: { message_id: message?.id ?? "" } })).then((r) =>
        as<{ id: string; body: string; edited_at: string }[]>(r),
      ),
  });
  return (
    <Modal open={Boolean(message)} title={t("cmEditHistory")} onClose={onClose}>
      {history.isPending ? (
        <Loading />
      ) : (
        <ul className="cm-history">
          {(history.data ?? []).map((e) => (
            <li key={e.id}>
              <time dateTime={e.edited_at}>{formatDateTime(e.edited_at)}</time>
              <p className="msg-body">{e.body}</p>
            </li>
          ))}
        </ul>
      )}
      <div className="dialog-actions">
        <Button kind="primary" onClick={onClose}>
          {t("close")}
        </Button>
      </div>
    </Modal>
  );
}

function Thread({ id }: { id: string }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const refresh = useRefreshMessaging();
  const visible = usePageVisible();
  const detail = useQuery({
    queryKey: ["messaging", "conversation", id],
    queryFn: () =>
      call(messagingConversationsGet({ path: { conversation_id: id } })).then((r) =>
        as<ConversationDetail>(r),
      ),
    refetchInterval: 60_000,
  });
  const thread = useThread(id);
  const [reply, setReply] = useState<ChatMessage | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<ChatMessage | null>(null);
  const [reporting, setReporting] = useState<ChatMessage | null>(null);
  const [history, setHistory] = useState<ChatMessage | null>(null);
  const [settings, setSettings] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const lastRead = useRef<string | null>(null);
  const last = thread.messages[thread.messages.length - 1];

  useEffect(() => {
    const element = scroller.current;
    if (element && stick.current) element.scrollTop = element.scrollHeight;
  }, [thread.messages.length, last?.id]);

  // What is on screen has been read: tell the server once per newest message.
  useEffect(() => {
    if (!visible || !thread.loaded || !last || lastRead.current === last.id) return;
    lastRead.current = last.id;
    call(messagingConversationsRead({ path: { conversation_id: id }, body: { up_to_id: last.id } }))
      .then(() => queryClient.invalidateQueries({ queryKey: ["messaging"] }))
      .catch(() => undefined);
  }, [visible, thread.loaded, last, id, queryClient]);

  const mute = useMutation({
    mutationFn: (muted: boolean) =>
      call(messagingConversationsUpdate({ path: { conversation_id: id }, body: { muted } })),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: (m: ChatMessage) => call(messagingMessagesDelete({ path: { message_id: m.id } })),
    onSuccess: async () => {
      setRemoving(null);
      await thread.poll();
      await refresh();
      toast(t("cmDeletedToast"));
    },
  });

  if (detail.error instanceof ApiError && detail.error.status === 404) return <NotFound />;
  const d = detail.data;
  if (!d) return <Loading />;
  return (
    <section className="msg-thread" aria-label={d.title || t("cmConversation")}>
      <header className="msg-thread-head">
        <Link to="/messaging" className="msg-back">
          {t("cmAllConversations")}
        </Link>
        <h2 className="msg-thread-title">{d.title}</h2>
        {d.kind === "group" ? (
          <span className="muted">{t("cmMembers", { count: d.members.length })}</span>
        ) : null}
        <span className="msg-thread-actions">
          <Switch
            label={t("cmMuteConversation")}
            checked={d.muted}
            onChange={(event) => mute.mutate(event.target.checked)}
          />
          {d.kind === "group" ? (
            <Button icon={Settings} onClick={() => setSettings(true)}>
              {t("cmGroupSettings")}
            </Button>
          ) : null}
        </span>
      </header>
      <ErrorBanner error={thread.error ?? mute.error ?? remove.error} />
      {thread.hasMore ? (
        <Button className="msg-older" onClick={() => void thread.older()}>
          {t("cmOlderMessages")}
        </Button>
      ) : null}
      <div
        className="msg-log"
        role="log"
        aria-live="polite"
        aria-label={t("cmMessages")}
        ref={scroller}
        tabIndex={0}
        onScroll={(event) => {
          const el = event.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        <ol className="msg-items">
          {!thread.loaded ? (
            <li>
              <Loading />
            </li>
          ) : thread.messages.length === 0 ? (
            <li className="muted msg-empty-note">{t("cmThreadEmpty")}</li>
          ) : (
            thread.messages.map((m) => (
              <MessageView
                key={m.id}
                message={m}
                canSend={d.can_send}
                editing={editing === m.id}
                onReply={setReply}
                onEdit={(x) => setEditing(x.id)}
                onCancelEdit={() => setEditing(null)}
                onSaveEdit={async (x, text) => {
                  const saved = as<ChatMessage>(
                    await call(
                      messagingMessagesEdit({ path: { message_id: x.id }, body: { body: text } }),
                    ),
                  );
                  thread.merge([saved]);
                  setEditing(null);
                  await refresh();
                }}
                onDelete={setRemoving}
                onReport={setReporting}
                onHistory={setHistory}
              />
            ))
          )}
        </ol>
      </div>
      <Composer
        key={id}
        conversationId={id}
        canSend={d.can_send}
        reply={reply}
        onCancelReply={() => setReply(null)}
        onSent={(m) => {
          stick.current = true;
          thread.merge([m]);
        }}
      />
      {d.kind === "group" ? (
        <MembersDialog
          key={String(settings)}
          open={settings}
          detail={d}
          onClose={() => setSettings(false)}
        />
      ) : null}
      <ConfirmDialog
        open={Boolean(removing)}
        title={t("cmDeleteMessageTitle")}
        body={t("cmDeleteMessageBody")}
        confirmLabel={t("delete")}
        danger
        busy={remove.isPending}
        onConfirm={() => removing && remove.mutate(removing)}
        onCancel={() => setRemoving(null)}
      />
      <ReportDialog message={reporting} onClose={() => setReporting(null)} />
      <HistoryDialog message={history} onClose={() => setHistory(null)} />
    </section>
  );
}

// --- starting conversations -----------------------------------------------------------------------

function NewDirect({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const refresh = useRefreshMessaging();
  const start = useMutation({
    mutationFn: (userId: string) =>
      call(messagingConversationsCreate({ body: { kind: "direct", user_id: userId } })).then((r) =>
        as<ConversationDetail>(r),
      ),
    onSuccess: async (made) => {
      await refresh();
      onClose();
      navigate(`/messaging/${made.id}`);
    },
  });
  return (
    <Modal open={open} title={t("cmNewMessage")} onClose={onClose}>
      <p className="dialog-text">{t("cmNewMessageBody")}</p>
      <PersonPicker
        label={t("cmToPerson")}
        source="messaging"
        enabled={open}
        onPick={(p) => start.mutate(p.id)}
      />
      <ErrorBanner error={start.error} />
      <div className="dialog-actions">
        <Button onClick={onClose}>{t("cancel")}</Button>
      </div>
    </Modal>
  );
}

function NewGroup({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const refresh = useRefreshMessaging();
  const [title, setTitle] = useState("");
  const [people, setPeople] = useState<{ id: string; name: string }[]>([]);
  const create = useMutation({
    mutationFn: () =>
      call(
        messagingConversationsCreate({
          body: { kind: "group", title, member_ids: people.map((p) => p.id) },
        }),
      ).then((r) => as<ConversationDetail>(r)),
    onSuccess: async (made) => {
      await refresh();
      setTitle("");
      setPeople([]);
      onClose();
      navigate(`/messaging/${made.id}`);
    },
  });
  return (
    <Modal open={open} title={t("cmNewGroup")} onClose={onClose}>
      <TextField
        label={t("cmGroupName")}
        value={title}
        maxLength={100}
        onChange={(event) => setTitle(event.target.value)}
        error={fieldError(create.error, "title")}
      />
      <PersonPicker
        label={t("cmAddMember")}
        source="messaging"
        enabled={open}
        exclude={new Set(people.map((p) => p.id))}
        onPick={(p) => setPeople((all) => [...all, { id: p.id, name: p.name }])}
      />
      <ChipList
        label={t("cmChosenMembers")}
        items={people}
        onRemove={(id) => setPeople((all) => all.filter((p) => p.id !== id))}
        onRestore={(item) => setPeople((all) => [...all, item])}
      />
      <ErrorBanner error={create.error} />
      <div className="dialog-actions">
        <Button onClick={onClose}>{t("cancel")}</Button>
        <Button
          kind="primary"
          busy={create.isPending}
          disabled={!title.trim() || people.length === 0}
          onClick={() => create.mutate()}
        >
          {t("cmCreateGroup")}
        </Button>
      </div>
    </Modal>
  );
}

export function MessagesPage() {
  const { id } = useParams();
  const { me } = useSession();
  const on = useCommOn().messaging;
  const [dialog, setDialog] = useState<"direct" | "group" | null>(null);
  if (!on) return <NotFound />;
  return (
    <Page
      title={t("cmMessages")}
      actions={
        <>
          {can(me, "messaging.admin.moderate") ? (
            <ButtonLink to="/messaging/reports">{t("cmReportedMessages")}</ButtonLink>
          ) : null}
          {groupsOn(me) ? (
            <Button onClick={() => setDialog("group")}>{t("cmNewGroup")}</Button>
          ) : null}
          <Button kind="primary" icon={MessageSquare} onClick={() => setDialog("direct")}>
            {t("cmNewMessage")}
          </Button>
        </>
      }
    >
      <div className="msg-layout" data-thread={id ? "open" : "closed"}>
        <ConversationPane currentId={id} />
        {id ? (
          <Thread key={id} id={id} />
        ) : (
          <section className="msg-thread msg-thread-empty" aria-label={t("cmConversation")}>
            <EmptyState
              icon={MessageSquare}
              title={t("cmChooseConversation")}
              body={t("cmChooseConversationBody")}
            />
          </section>
        )}
      </div>
      <NewDirect
        key={`d${dialog === "direct"}`}
        open={dialog === "direct"}
        onClose={() => setDialog(null)}
      />
      <NewGroup
        key={`g${dialog === "group"}`}
        open={dialog === "group"}
        onClose={() => setDialog(null)}
      />
    </Page>
  );
}

// --- moderation ------------------------------------------------------------------------------------

type Report = {
  id: string;
  status: string;
  reason: string;
  reporter: { name: string } | null;
  created_at: string;
  message: {
    id: string;
    body: string;
    deleted: boolean;
    sender: { name: string } | null;
    written_at: string;
    conversation: { id: string; kind: string; title: string };
  };
};

export function ReportedMessagesPage() {
  const { me } = useSession();
  const on = useCommOn().messaging && can(me, "messaging.admin.moderate");
  const refresh = useRefreshMessaging();
  const toast = useToast();
  const [status, setStatus] = useState("open");
  const [page, setPage] = useQueryPage("rep.");
  const [removing, setRemoving] = useState<Report | null>(null);
  const [reason, setReason] = useState("");
  const list = useQuery({
    enabled: on,
    queryKey: ["messaging", "reports", { status, page }],
    queryFn: () =>
      call(messagingReportsList({ query: { status, page, page_size: 20 } })).then((r) =>
        as<Paged<Report>>(r),
      ),
  });
  const dismiss = useMutation({
    mutationFn: (r: Report) => call(messagingReportsDismiss({ path: { report_id: r.id } })),
    onSuccess: async () => {
      await refresh();
      toast(t("cmDismissedToast"));
    },
  });
  const take = useMutation({
    mutationFn: (r: Report) =>
      call(messagingMessagesRemove({ path: { message_id: r.message.id }, body: { reason } })),
    onSuccess: async () => {
      setRemoving(null);
      setReason("");
      await refresh();
      toast(t("cmRemovedToast"));
    },
  });
  if (!on) return <NotFound />;
  const rows = list.data?.results ?? [];
  return (
    <Page
      title={t("cmReportedMessages")}
      description={t("cmReportedDescription")}
      back={{ to: "/messaging", label: t("cmMessages") }}
    >
      <ErrorBanner error={list.error ?? dismiss.error} />
      <div className="toolbar">
        <select
          className="filter-select"
          aria-label={t("cmReportStatus")}
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            setPage(1);
          }}
        >
          <option value="open">{t("cmReportOpen")}</option>
          <option value="removed">{t("cmReportRemoved")}</option>
          <option value="dismissed">{t("cmReportDismissed")}</option>
          <option value="all">{t("all")}</option>
        </select>
      </div>
      <SectionCard flush>
        {list.isPending ? (
          <Loading />
        ) : rows.length === 0 ? (
          <EmptyState icon={Flag} title={t("cmNoReports")} />
        ) : (
          <ul className="ann-list" aria-label={t("cmReportedMessages")}>
            {rows.map((r) => (
              <li key={r.id} className="ann-item cm-report">
                <p className="cm-report-body">“{r.message.body}”</p>
                <p className="muted">
                  {t("cmReportLine", {
                    sender: r.message.sender?.name ?? "",
                    reporter: r.reporter?.name ?? "",
                    reason: r.reason,
                  })}
                </p>
                {r.status === "open" ? (
                  <div className="form-actions">
                    <Button onClick={() => dismiss.mutate(r)} busy={dismiss.isPending}>
                      {t("cmDismiss")}
                    </Button>
                    <Button kind="danger" onClick={() => setRemoving(r)}>
                      {t("cmRemoveMessage")}
                    </Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {list.data && list.data.count > 20 ? (
          <Pager page={page} pageSize={20} count={list.data.count} onPage={setPage} />
        ) : null}
      </SectionCard>
      <Modal
        open={Boolean(removing)}
        title={t("cmRemoveMessage")}
        onClose={() => setRemoving(null)}
      >
        <TextArea
          label={t("reason")}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          error={fieldError(take.error, "reason")}
        />
        <ErrorBanner error={take.error} />
        <div className="dialog-actions">
          <Button onClick={() => setRemoving(null)}>{t("cancel")}</Button>
          <Button
            kind="danger"
            busy={take.isPending}
            disabled={!reason.trim()}
            onClick={() => removing && take.mutate(removing)}
          >
            {t("cmRemoveMessage")}
          </Button>
        </div>
      </Modal>
    </Page>
  );
}
