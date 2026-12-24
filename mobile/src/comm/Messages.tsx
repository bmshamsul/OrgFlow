/** Messages on the phone: the conversation list, a conversation that keeps itself up to date by
 * polling (every 5 seconds while the app is in the foreground; a push message wakes the phone
 * otherwise and never carries the text), new direct and group conversations, members, and the
 * moderators' list of reported messages. */
import {
  messagingConversationsArchive,
  messagingConversationsCreate,
  messagingConversationsLeave,
  messagingConversationsRead,
  messagingConversationsUpdate,
  messagingMembersAdd,
  messagingMembersRemove,
  messagingMembersUpdate,
  messagingMessagesDelete,
  messagingMessagesEdit,
  messagingMessagesHistory,
  messagingMessagesRemove,
  messagingMessagesReport,
  messagingMessagesSend,
  messagingReportsDismiss,
} from "@orgflow/api-client";
import { router, useLocalSearchParams } from "expo-router";
import { MessageSquare, Paperclip, Plus, Send, Users } from "lucide-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  FlatList,
  StyleSheet,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";

import { FormSheet } from "../admin/QuickCreate";
import { errorText, useLoad, type Outcome } from "../admin/api";
import { clock, dateIn } from "../attendance/model";
import { pickAttachment, sizeText, uploadAttachment, type UploadedFile } from "../files";
import { shortDay } from "../format";
import { AttachmentRow } from "../leave/Attachments";
import { useSession, useSessionManager } from "../SessionContext";
import { t } from "../strings";
import { space, useTheme } from "../theme";
import {
  Button,
  Chip,
  ConfirmDialog,
  EmptyState,
  ErrorText,
  Fab,
  ListGroup,
  ListRow,
  PersonRow,
  Picker,
  Screen,
  SearchField,
  SectionCard,
  SegmentedControl,
  Skeleton,
  SkeletonRows,
  Snackbar,
  StatusPill,
  SwitchRow,
  TextField,
  Txt,
} from "../ui";
import { commAccess } from "./access";
import {
  PAGE_SIZE,
  ccall,
  loadConversation,
  loadConversations,
  loadMessages,
  loadReports,
  searchMessages,
  searchPeople,
} from "./api";
import {
  ChosenList,
  FeedList,
  PersonSearch,
  useRefreshOnFocus,
  usePageFeed,
  usePolling,
  useZone,
} from "./Bits";
import {
  type ChatMessage,
  type ConversationDetail,
  type ConversationRow,
  type MessageHit,
  type MessageReport,
  type PersonRef,
} from "./model";
import { useCommSummary } from "./Summary";
import { useSettled } from "../work/Bits";

export const THREAD_POLL_MS = 5_000;
export const LIST_POLL_MS = 15_000;

/** "09:30" today, "15 Dec 09:30" before. */
function stamp(iso: string, zone: string): string {
  const day = dateIn(iso, zone);
  const today = dateIn(new Date().toISOString(), zone);
  return day === today ? clock(iso, zone) : `${shortDay(day)} ${clock(iso, zone)}`;
}

function lastLine(row: ConversationRow): string {
  const last = row.last_message;
  if (!last) return t("cmNoMessagesYet");
  if (last.deleted) return t("cmMessageDeleted");
  const text = last.body || (last.attachments.length > 0 ? t("cmAttachmentSent") : "");
  return last.mine ? t("cmYouSaid", { text }) : text;
}

// --- the list ----------------------------------------------------------------------------------

function ConversationItem({ row }: { row: ConversationRow }) {
  const theme = useTheme();
  return (
    <ListRow
      icon={row.kind === "group" ? Users : MessageSquare}
      title={row.title}
      subtitle={lastLine(row)}
      trailing={
        row.unread > 0 ? (
          <StatusPill label={t("cmUnreadCount", { count: row.unread })} tone="info" />
        ) : row.muted ? (
          <Txt variant="caption" style={{ color: theme.textMuted }}>
            {t("cmMuted")}
          </Txt>
        ) : undefined
      }
      onPress={() => router.push({ pathname: "/messages/[id]", params: { id: row.id } })}
      testID={`conversation-${row.id}`}
    />
  );
}

function SearchResults({ q }: { q: string }) {
  const hits = usePageFeed<MessageHit>((page) => searchMessages(q, page), `search:${q}`, PAGE_SIZE);
  return (
    <SectionCard padded={false}>
      <FeedList
        feed={hits}
        icon={MessageSquare}
        empty={t("cmNoMessagesFound")}
        testID="message-hits"
      >
        {(rows) => (
          <ListGroup>
            {rows.map((h) => (
              <ListRow
                key={h.id}
                title={h.conversation.title}
                subtitle={`${h.mine ? t("cmYou") : (h.sender?.name ?? "")}: ${h.body}`}
                onPress={() =>
                  router.push({ pathname: "/messages/[id]", params: { id: h.conversation.id } })
                }
                testID={`message-hit-${h.id}`}
              />
            ))}
          </ListGroup>
        )}
      </FeedList>
    </SectionCard>
  );
}

export function ConversationList() {
  const { me } = useSession();
  const access = commAccess(me);
  const { refresh } = useCommSummary();
  const [text, setText] = useState("");
  const q = useSettled(text);
  const [rows, setRows] = useState<ConversationRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    void loadConversations().then((r) => {
      if (r.ok) {
        setRows(r.data.results);
        setFailed(false);
      } else setFailed(true);
    });
    refresh();
  }, [refresh]);
  // Once on opening, again when the screen comes back, and every 15 seconds in the foreground.
  useEffect(() => {
    load();
  }, [load]);
  useRefreshOnFocus(load);
  usePolling(load, LIST_POLL_MS);
  return (
    <Screen
      testID="messages"
      refreshing={false}
      onRefresh={load}
      overlay={
        access.direct || access.groups ? (
          <Fab
            label={t("cmNewMessage")}
            icon={Plus}
            onPress={() => router.push("/messages/new")}
            testID="message-new"
          />
        ) : undefined
      }
    >
      <SearchField
        value={text}
        onChangeText={setText}
        placeholder={t("cmSearchMessages")}
        testID="messages-search"
      />
      {q.length >= 2 ? (
        <SearchResults q={q} />
      ) : (
        <SectionCard padded={false}>
          {rows === null ? (
            failed ? (
              <View style={styles.pad}>
                <ErrorText testID="conversations-error">{t("loadFailed")}</ErrorText>
                <Button label={t("retry")} kind="outlined" onPress={load} />
              </View>
            ) : (
              <SkeletonRows count={3} />
            )
          ) : rows.length === 0 ? (
            <EmptyState
              icon={MessageSquare}
              title={t("cmNoConversations")}
              body={t("cmNoConversationsBody")}
              testID="conversations-empty"
            />
          ) : (
            <ListGroup>
              {rows.map((row) => (
                <ConversationItem key={row.id} row={row} />
              ))}
            </ListGroup>
          )}
        </SectionCard>
      )}
    </Screen>
  );
}

// --- a conversation ----------------------------------------------------------------------------

/** The messages of a conversation, kept up to date by asking for what changed after a cursor. */
export function useThread(id: string) {
  const [state, setState] = useState<{
    messages: ChatMessage[];
    hasMore: boolean;
    loaded: boolean;
    failed: boolean;
  }>({ messages: [], hasMore: false, loaded: false, failed: false });
  const cursor = useRef(0);
  const first = useRef(0);
  const busy = useRef(false);

  const merge = useCallback((incoming: ChatMessage[]) => {
    setState((s) => {
      const byId = new Map(s.messages.map((m) => [m.id, m] as const));
      for (const m of incoming) {
        // A change to a message older than what is shown waits until that part is loaded.
        if (!byId.has(m.id) && first.current > 0 && m.seq < first.current) continue;
        byId.set(m.id, m);
      }
      return { ...s, messages: [...byId.values()].sort((a, b) => a.seq - b.seq) };
    });
  }, []);

  const start = useCallback(() => {
    let alive = true;
    void loadMessages(id, { limit: 50 }).then((r) => {
      if (!alive) return;
      if (!r.ok) {
        setState((s) => ({ ...s, failed: true }));
        return;
      }
      cursor.current = r.data.cursor;
      first.current = r.data.results[0]?.seq ?? 0;
      setState({ messages: r.data.results, hasMore: r.data.has_more, loaded: true, failed: false });
    });
    return () => {
      alive = false;
    };
  }, [id]);
  useEffect(() => start(), [start]);

  const poll = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      for (let round = 0; round < 5; round += 1) {
        const r = await loadMessages(id, { changed_since: cursor.current, limit: 100 });
        if (!r.ok) break;
        if (r.data.results.length > 0) {
          merge(r.data.results);
          cursor.current = Math.max(cursor.current, r.data.cursor);
        }
        if (!r.data.has_more) break;
      }
    } finally {
      busy.current = false;
    }
  }, [id, merge]);

  const older = useCallback(async () => {
    const top = state.messages[0];
    if (!top) return;
    const r = await loadMessages(id, { before: top.id, limit: 50 });
    if (!r.ok) return;
    first.current = r.data.results[0]?.seq ?? first.current;
    setState((s) => {
      const byId = new Map(s.messages.map((m) => [m.id, m] as const));
      for (const m of r.data.results) if (!byId.has(m.id)) byId.set(m.id, m);
      return {
        ...s,
        hasMore: r.data.has_more,
        messages: [...byId.values()].sort((a, b) => a.seq - b.seq),
      };
    });
  }, [id, state.messages]);

  usePolling(() => void poll(), THREAD_POLL_MS, state.loaded);
  return { ...state, merge, poll, older };
}

function Bubble({
  message,
  group,
  zone,
  onActions,
}: {
  message: ChatMessage;
  group: boolean;
  zone: string;
  onActions: (m: ChatMessage) => void;
}) {
  const theme = useTheme();
  const gone = message.deleted || message.removed_by_moderator;
  return (
    <View style={[styles.bubbleRow, message.mine ? styles.mineRow : styles.theirRow]}>
      <View
        style={[
          styles.bubble,
          {
            backgroundColor: message.mine ? theme.primarySubtle : theme.surface,
            borderColor: theme.border,
          },
        ]}
        testID={`message-${message.id}`}
      >
        {!message.mine && group && message.sender ? (
          <Txt variant="caption" tone="primary" testID={`message-sender-${message.id}`}>
            {message.sender.name}
          </Txt>
        ) : null}
        {message.reply_to ? (
          <View style={[styles.quote, { borderLeftColor: theme.primary }]}>
            <Txt variant="caption" tone="secondary">
              {message.reply_to.sender?.name ?? ""}
            </Txt>
            <Txt variant="caption" tone="secondary" numberOfLines={2}>
              {message.reply_to.unavailable
                ? t("cmReplyUnavailable")
                : message.reply_to.deleted
                  ? t("cmMessageDeleted")
                  : message.reply_to.excerpt}
            </Txt>
          </View>
        ) : null}
        {gone ? (
          <Txt variant="body" tone="muted">
            {message.removed_by_moderator ? t("cmRemovedByModerator") : t("cmMessageDeleted")}
          </Txt>
        ) : (
          <Txt variant="body" selectable testID={`message-text-${message.id}`}>
            {message.body}
          </Txt>
        )}
        {!gone && message.attachments.length > 0 ? (
          <View style={styles.attachments}>
            {message.attachments.map((f) => (
              <AttachmentRow key={f.id} file={f} />
            ))}
          </View>
        ) : null}
        <View style={styles.bubbleFoot}>
          <Txt variant="caption" tone="muted">
            {stamp(message.created_at, zone)}
            {message.edited_at && !gone ? ` · ${t("cmEdited")}` : ""}
          </Txt>
          {!gone ? (
            <Button
              label={t("cmMessageActions")}
              kind="text"
              fullWidth={false}
              onPress={() => onActions(message)}
              testID={`message-actions-${message.id}`}
            />
          ) : null}
        </View>
      </View>
    </View>
  );
}

type MessageDialog = "delete" | "report" | "history" | null;

export function ConversationScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <ConversationBody key={String(id)} id={String(id)} />;
}

function ConversationBody({ id }: { id: string }) {
  const theme = useTheme();
  const zone = useZone();
  const session = useSessionManager();
  const { refresh } = useCommSummary();
  const detail = useLoad<ConversationDetail>(() => loadConversation(id), `conversation:${id}`);
  const thread = useThread(id);
  const [text, setText] = useState("");
  const [reply, setReply] = useState<ChatMessage | null>(null);
  const [editing, setEditing] = useState<ChatMessage | null>(null);
  const [files, setFiles] = useState<UploadedFile[]>([]);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [actionsFor, setActionsFor] = useState<ChatMessage | null>(null);
  const [target, setTarget] = useState<ChatMessage | null>(null);
  const [dialog, setDialog] = useState<MessageDialog>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState("");
  const [membersOpen, setMembersOpen] = useState(false);
  const [message, setMessage] = useState("");
  const list = useRef<FlatList<ChatMessage>>(null);
  const stick = useRef(true);
  const lastRead = useRef("");

  const reloadDetail = detail.reload;
  usePolling(reloadDetail, 60_000);
  const conversation = detail.data;
  const lastId = thread.messages[thread.messages.length - 1]?.id ?? "";

  // The person has seen what is on the screen: tell the server (only while the app is shown).
  useEffect(() => {
    if (!thread.loaded || !lastId || lastRead.current === lastId) return;
    lastRead.current = lastId;
    void ccall(
      messagingConversationsRead({ path: { conversation_id: id }, body: { up_to_id: lastId } }),
    ).then(() => refresh());
  }, [thread.loaded, lastId, id, refresh]);

  if (!conversation)
    return (
      <Screen testID="conversation">
        {detail.failed ? (
          <>
            <ErrorText>{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={detail.reload} />
          </>
        ) : (
          <Skeleton height={200} />
        )}
      </Screen>
    );

  const canWrite = conversation.can_send && !conversation.archived;
  const group = conversation.kind === "group";

  function actionsOf(m: ChatMessage) {
    const out: { key: string; label: string }[] = [];
    if (canWrite) out.push({ key: "reply", label: t("cmReply") });
    if (m.mine && canWrite) out.push({ key: "edit", label: t("cmEdit") });
    if (m.mine && m.edited_at) out.push({ key: "history", label: t("cmEditHistory") });
    if (m.mine) out.push({ key: "delete", label: t("cmDelete") });
    if (!m.mine) out.push({ key: "report", label: t("cmReport") });
    return out;
  }

  async function attach() {
    setError("");
    let picked;
    try {
      picked = await pickAttachment();
    } catch {
      setError(t("attachmentPickFailed"));
      return;
    }
    if (!picked) return;
    setUploading(true);
    const result = await uploadAttachment(session, picked, "messaging.attachment");
    setUploading(false);
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    setFiles((current) => [
      ...current,
      { id: result.data.id, name: result.data.name, size: result.data.size },
    ]);
  }

  async function send() {
    const body = text.trim();
    if (sending || (!body && files.length === 0)) return;
    setSending(true);
    setError("");
    if (editing) {
      const saved = await ccall<ChatMessage>(
        messagingMessagesEdit({ path: { message_id: editing.id }, body: { body } }),
      );
      setSending(false);
      if (!saved.ok) {
        setError(errorText(saved) || t("cmSendFailed"));
        return;
      }
      thread.merge([saved.data]);
      setEditing(null);
      setText("");
      return;
    }
    const saved = await ccall<ChatMessage>(
      messagingMessagesSend({
        path: { conversation_id: id },
        body: { body, reply_to_id: reply?.id ?? null, file_ids: files.map((f) => f.id) },
      }),
    );
    setSending(false);
    if (!saved.ok) {
      setError(errorText(saved) || t("cmSendFailed"));
      return;
    }
    thread.merge([saved.data]);
    stick.current = true;
    setText("");
    setReply(null);
    setFiles([]);
    refresh();
  }

  async function run(action: () => Promise<Outcome<unknown>>, done: string) {
    setBusy(true);
    setDialogError("");
    const result = await action();
    setBusy(false);
    if (!result.ok) {
      setDialogError(errorText(result));
      return false;
    }
    setDialog(null);
    setReason("");
    setMessage(done);
    return true;
  }

  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    stick.current = contentSize.height - (contentOffset.y + layoutMeasurement.height) < 80;
  };

  return (
    <Screen
      scroll={false}
      testID="conversation"
      overlay={
        <Snackbar message={message} onDismiss={() => setMessage("")} testID="conversation-toast" />
      }
    >
      <View style={styles.header}>
        <View style={styles.headerText}>
          <Txt variant="sectionTitle" numberOfLines={1} testID="conversation-title">
            {conversation.title}
          </Txt>
          {group ? (
            <Txt variant="secondary" tone="secondary">
              {t("cmMembers", { count: conversation.members.length })}
            </Txt>
          ) : null}
        </View>
        {group ? (
          <Button
            label={t("cmMembersTitle")}
            kind="outlined"
            icon={Users}
            fullWidth={false}
            onPress={() => setMembersOpen(true)}
            testID="conversation-members"
          />
        ) : null}
      </View>
      {!group ? (
        <View style={styles.muteRow}>
          <MuteRow conversation={conversation} onChanged={detail.reload} />
        </View>
      ) : null}
      <FlatList
        ref={list}
        style={styles.list}
        contentContainerStyle={styles.listContent}
        data={thread.messages}
        keyExtractor={(m) => m.id}
        renderItem={({ item }) => (
          <Bubble message={item} group={group} zone={zone} onActions={setActionsFor} />
        )}
        onScroll={onScroll}
        scrollEventThrottle={64}
        onContentSizeChange={() => {
          if (stick.current) list.current?.scrollToEnd({ animated: false });
        }}
        ListHeaderComponent={
          thread.hasMore ? (
            <Button
              label={t("cmOlderMessages")}
              kind="text"
              onPress={() => void thread.older()}
              testID="messages-older"
            />
          ) : undefined
        }
        ListEmptyComponent={
          thread.loaded ? (
            <Txt variant="body" tone="secondary" style={styles.empty} testID="thread-empty">
              {t("cmThreadEmpty")}
            </Txt>
          ) : (
            <SkeletonRows count={3} />
          )
        }
        testID="thread"
      />
      {conversation.archived ? (
        <Txt
          variant="secondary"
          tone="secondary"
          style={styles.note}
          testID="conversation-archived"
        >
          {t("cmArchivedNote")}
        </Txt>
      ) : canWrite ? (
        <View style={styles.composer}>
          {reply ? (
            <View style={styles.banner}>
              <Txt variant="caption" tone="secondary" style={styles.flex} numberOfLines={1}>
                {t("cmReplyingTo", { name: reply.sender?.name ?? t("cmYou") })}
              </Txt>
              <Button
                label={t("cmCancel")}
                kind="text"
                fullWidth={false}
                onPress={() => setReply(null)}
                testID="reply-cancel"
              />
            </View>
          ) : null}
          {editing ? (
            <View style={styles.banner}>
              <Txt variant="caption" tone="secondary" style={styles.flex}>
                {t("cmEditingMessage")}
              </Txt>
              <Button
                label={t("cmCancel")}
                kind="text"
                fullWidth={false}
                onPress={() => {
                  setEditing(null);
                  setText("");
                }}
                testID="edit-cancel"
              />
            </View>
          ) : null}
          {files.map((f) => (
            <View key={f.id} style={styles.banner}>
              <Paperclip size={16} strokeWidth={1.75} color={theme.textMuted} />
              <Txt variant="caption" style={styles.flex} numberOfLines={1}>
                {f.name} ({sizeText(f.size)})
              </Txt>
              <Button
                label={t("cmRemove")}
                kind="text"
                fullWidth={false}
                onPress={() => setFiles((c) => c.filter((x) => x.id !== f.id))}
                testID={`attachment-remove-${f.id}`}
              />
            </View>
          ))}
          {error ? <ErrorText testID="composer-error">{error}</ErrorText> : null}
          <TextField
            label={t("cmMessageInput")}
            value={text}
            onChangeText={setText}
            multiline
            numberOfLines={3}
            maxLength={4000}
            textAlignVertical="top"
            testID="message-input"
          />
          <View style={styles.actions}>
            {!editing ? (
              <Button
                label={t("cmAttach")}
                kind="outlined"
                icon={Paperclip}
                fullWidth={false}
                busy={uploading}
                disabled={files.length >= 5}
                onPress={() => void attach()}
                testID="message-attach"
              />
            ) : null}
            <View style={styles.flex}>
              <Button
                label={t("cmSend")}
                icon={Send}
                busy={sending}
                disabled={!text.trim() && files.length === 0}
                onPress={() => void send()}
                testID="message-send"
              />
            </View>
          </View>
        </View>
      ) : null}

      <Picker
        visible={actionsFor !== null}
        title={t("cmMessageActions")}
        options={actionsFor ? actionsOf(actionsFor) : []}
        selected={null}
        onClose={() => setActionsFor(null)}
        onSelect={(key) => {
          const m = actionsFor;
          setActionsFor(null);
          if (!m || !key) return;
          setDialogError("");
          if (key === "reply") setReply(m);
          else if (key === "edit") {
            setEditing(m);
            setReply(null);
            setText(m.body);
          } else {
            setTarget(m);
            setDialog(key as MessageDialog);
          }
        }}
        testID="message-actions"
      />
      <ConfirmDialog
        visible={dialog === "delete"}
        title={t("cmDeleteMessageTitle")}
        body={t("cmDeleteMessageBody")}
        confirmLabel={t("cmDelete")}
        danger
        busy={busy}
        error={dialogError}
        onConfirm={() =>
          void run(
            () => ccall(messagingMessagesDelete({ path: { message_id: target?.id ?? "" } })),
            t("cmDeletedToast"),
          ).then(async (ok) => {
            if (ok) await thread.poll();
          })
        }
        onCancel={() => setDialog(null)}
        testID="message-delete-confirm"
      />
      <ConfirmDialog
        visible={dialog === "report"}
        title={t("cmReportTitle")}
        body={t("cmReportBody")}
        confirmLabel={t("cmReport")}
        busy={busy}
        error={dialogError}
        confirmDisabled={!reason.trim()}
        onConfirm={() =>
          void run(
            () =>
              ccall(
                messagingMessagesReport({
                  path: { message_id: target?.id ?? "" },
                  body: { reason: reason.trim() },
                }),
              ),
            t("cmReportedToast"),
          )
        }
        onCancel={() => {
          setDialog(null);
          setReason("");
        }}
        testID="message-report-confirm"
      >
        <TextField
          label={t("cmReason")}
          value={reason}
          onChangeText={setReason}
          testID="message-report-reason"
        />
      </ConfirmDialog>
      <History
        message={dialog === "history" ? target : null}
        onClose={() => setDialog(null)}
        zone={zone}
      />
      {group ? (
        <MembersSheet
          visible={membersOpen}
          conversation={conversation}
          onClose={() => setMembersOpen(false)}
          onChanged={detail.reload}
          onLeft={() => {
            setMembersOpen(false);
            refresh();
            router.back();
          }}
        />
      ) : null}
    </Screen>
  );
}

function MuteRow({
  conversation,
  onChanged,
}: {
  conversation: ConversationDetail;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <SwitchRow
      label={t("cmMute")}
      value={conversation.muted}
      onChange={(muted) => {
        if (busy) return;
        setBusy(true);
        void ccall(
          messagingConversationsUpdate({
            path: { conversation_id: conversation.id },
            body: { muted },
          }),
        ).then(() => {
          setBusy(false);
          onChanged();
        });
      }}
      testID="conversation-mute"
    />
  );
}

function History({
  message,
  onClose,
  zone,
}: {
  message: ChatMessage | null;
  onClose: () => void;
  zone: string;
}) {
  const id = message?.id ?? "";
  const loaded = useLoad<{ id: string; body: string; edited_at: string }[]>(
    () => ccall(messagingMessagesHistory({ path: { message_id: id } })),
    `history:${id}`,
    Boolean(message),
  );
  return (
    <FormSheet
      visible={message !== null}
      title={t("cmEditHistory")}
      onClose={onClose}
      testID="message-history"
    >
      {loaded.loading ? (
        <Skeleton height={60} />
      ) : (loaded.data ?? []).length === 0 ? (
        <Txt variant="body" tone="secondary">
          {t("cmNoHistory")}
        </Txt>
      ) : (
        (loaded.data ?? []).map((h) => (
          <View key={h.id} style={styles.history}>
            <Txt variant="caption" tone="muted">
              {stamp(h.edited_at, zone)}
            </Txt>
            <Txt variant="body">{h.body}</Txt>
          </View>
        ))
      )}
    </FormSheet>
  );
}

// --- members -----------------------------------------------------------------------------------

function MembersSheet({
  visible,
  conversation,
  onClose,
  onChanged,
  onLeft,
}: {
  visible: boolean;
  conversation: ConversationDetail;
  onClose: () => void;
  onChanged: () => void;
  onLeft: () => void;
}) {
  const { me } = useSession();
  const [title, setTitle] = useState(conversation.title);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState<"leave" | "archive" | null>(null);
  const [busy, setBusy] = useState(false);
  const mine = me?.user.id;
  const call = async (action: () => Promise<Outcome<unknown>>, after?: () => void) => {
    setBusy(true);
    setError("");
    const result = await action();
    setBusy(false);
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    if (after) after();
    else onChanged();
  };
  const id = conversation.id;
  return (
    <FormSheet
      visible={visible}
      title={t("cmGroupSettings")}
      onClose={onClose}
      testID="members-sheet"
    >
      {error ? <ErrorText testID="members-error">{error}</ErrorText> : null}
      {conversation.can_manage ? (
        <>
          <TextField
            label={t("cmGroupName")}
            value={title}
            onChangeText={setTitle}
            testID="group-name"
          />
          <Button
            label={t("cmRename")}
            kind="outlined"
            busy={busy}
            missing={!title.trim() ? t("missingTitle") : null}
            onPress={() =>
              void call(() =>
                ccall(
                  messagingConversationsUpdate({
                    path: { conversation_id: id },
                    body: { title: title.trim() },
                  }),
                ),
              )
            }
            testID="group-rename"
          />
          <PersonSearch
            label={t("cmAddMember")}
            source="messaging"
            exclude={new Set(conversation.members.map((m) => m.id))}
            onPick={(p) =>
              void call(() =>
                ccall(
                  messagingMembersAdd({ path: { conversation_id: id }, body: { user_id: p.id } }),
                ),
              )
            }
            testID="group-add-member"
          />
        </>
      ) : null}
      <Txt variant="label" tone="secondary">
        {t("cmMembersTitle")}
      </Txt>
      <ListGroup>
        {conversation.members.map((m) => (
          <View key={m.id}>
            <ListRow
              title={m.id === mine ? `${m.name} (${t("cmYou")})` : m.name}
              subtitle={m.job_title || undefined}
              trailing={<Chip label={m.role === "admin" ? t("cmAdmin") : t("cmMember")} />}
              testID={`member-${m.id}`}
            />
            {conversation.can_manage && m.id !== mine ? (
              <View style={styles.memberActions}>
                <Button
                  label={m.role === "admin" ? t("cmMakeMember") : t("cmMakeAdmin")}
                  kind="text"
                  fullWidth={false}
                  onPress={() =>
                    void call(() =>
                      ccall(
                        messagingMembersUpdate({
                          path: { conversation_id: id, user_id: m.id },
                          body: { role: m.role === "admin" ? "member" : "admin" },
                        }),
                      ),
                    )
                  }
                  testID={`member-role-${m.id}`}
                />
                <Button
                  label={t("cmRemoveMember")}
                  kind="text"
                  fullWidth={false}
                  onPress={() =>
                    void call(() =>
                      ccall(
                        messagingMembersRemove({ path: { conversation_id: id, user_id: m.id } }),
                      ),
                    )
                  }
                  testID={`member-remove-${m.id}`}
                />
              </View>
            ) : null}
          </View>
        ))}
      </ListGroup>
      <SwitchRow
        label={t("cmMute")}
        value={conversation.muted}
        onChange={(muted) =>
          void call(() =>
            ccall(messagingConversationsUpdate({ path: { conversation_id: id }, body: { muted } })),
          )
        }
        testID="conversation-mute"
      />
      <Button
        label={t("cmLeaveGroup")}
        kind="danger"
        onPress={() => setConfirm("leave")}
        testID="group-leave"
      />
      {conversation.can_manage ? (
        <Button
          label={t("cmArchiveGroup")}
          kind="danger"
          onPress={() => setConfirm("archive")}
          testID="group-archive"
        />
      ) : null}
      <ConfirmDialog
        visible={confirm === "leave"}
        title={t("cmLeaveTitle")}
        body={t("cmLeaveBody")}
        confirmLabel={t("cmLeaveGroup")}
        danger
        busy={busy}
        onConfirm={() =>
          void call(
            () => ccall(messagingConversationsLeave({ path: { conversation_id: id } })),
            () => {
              setConfirm(null);
              onLeft();
            },
          )
        }
        onCancel={() => setConfirm(null)}
        testID="group-leave-confirm"
      />
      <ConfirmDialog
        visible={confirm === "archive"}
        title={t("cmArchiveGroupTitle")}
        body={t("cmArchiveGroupBody")}
        confirmLabel={t("cmArchiveGroup")}
        danger
        busy={busy}
        onConfirm={() =>
          void call(
            () => ccall(messagingConversationsArchive({ path: { conversation_id: id } })),
            () => {
              setConfirm(null);
              onChanged();
              onClose();
            },
          )
        }
        onCancel={() => setConfirm(null)}
        testID="group-archive-confirm"
      />
    </FormSheet>
  );
}

// --- a new conversation ------------------------------------------------------------------------

export function NewConversation() {
  const { me } = useSession();
  const access = commAccess(me);
  const { refresh } = useCommSummary();
  const [kind, setKind] = useState(access.direct ? "direct" : "group");
  const [typed, setTyped] = useState("");
  const q = useSettled(typed);
  const people = useLoad(
    async () => ({ ok: true as const, data: await searchPeople("messaging", q) }),
    `direct-people:${q}`,
    kind === "direct",
  );
  const [name, setName] = useState("");
  const [members, setMembers] = useState<PersonRef[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function open(body: Record<string, unknown>) {
    setBusy(true);
    setError("");
    const result = await ccall<ConversationDetail>(
      messagingConversationsCreate({ body: body as never }),
    );
    setBusy(false);
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    refresh();
    router.replace({ pathname: "/messages/[id]", params: { id: result.data.id } });
  }

  return (
    <Screen testID="new-conversation">
      {access.direct && access.groups ? (
        <SegmentedControl
          value={kind}
          onChange={setKind}
          segments={[
            { key: "direct", label: t("cmDirect"), testID: "new-direct" },
            { key: "group", label: t("cmGroup"), testID: "new-group" },
          ]}
        />
      ) : null}
      {error ? <ErrorText testID="new-conversation-error">{error}</ErrorText> : null}
      {kind === "direct" ? (
        <>
          <Txt variant="secondary" tone="secondary">
            {t("cmChoosePersonToWrite")}
          </Txt>
          <SearchField
            value={typed}
            onChangeText={setTyped}
            placeholder={t("cmSearchPerson")}
            testID="new-direct-search"
          />
          <SectionCard padded={false}>
            {people.loading && !people.data ? (
              <SkeletonRows count={3} />
            ) : (people.data ?? []).length === 0 ? (
              <EmptyState icon={Users} title={t("cmNoPeople")} />
            ) : (
              (people.data ?? []).map((p) => (
                <PersonRow
                  key={p.id}
                  id={p.id}
                  name={p.name}
                  detail={p.job_title || undefined}
                  onPress={() => !busy && void open({ kind: "direct", user_id: p.id })}
                  testID={`new-person-${p.id}`}
                />
              ))
            )}
          </SectionCard>
        </>
      ) : (
        <SectionCard>
          <TextField
            label={t("cmGroupName")}
            value={name}
            onChangeText={setName}
            maxLength={120}
            testID="new-group-name"
          />
          <PersonSearch
            label={t("cmAddMember")}
            source="messaging"
            exclude={new Set(members.map((m) => m.id))}
            onPick={(p) => setMembers((c) => [...c, p])}
            testID="new-group-add"
          />
          <ChosenList
            items={members.map((m) => ({ id: m.id, name: m.name, detail: m.job_title }))}
            onRemove={(id) => setMembers((c) => c.filter((m) => m.id !== id))}
            testID="new-group-member"
          />
          <Button
            label={t("cmCreateGroup")}
            busy={busy}
            missing={
              !name.trim() ? t("missingName") : members.length === 0 ? t("missingMembers") : null
            }
            onPress={() =>
              void open({ kind: "group", title: name.trim(), member_ids: members.map((m) => m.id) })
            }
            testID="new-group-create"
          />
        </SectionCard>
      )}
    </Screen>
  );
}

// --- moderation --------------------------------------------------------------------------------

export function ReportedMessages() {
  const [status, setStatus] = useState("open");
  const feed = usePageFeed<MessageReport>(
    (page) => loadReports(status, page),
    `reports:${status}`,
    PAGE_SIZE,
  );
  const zone = useZone();
  const [removing, setRemoving] = useState<MessageReport | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const { refresh } = useCommSummary();

  async function dismiss(report: MessageReport) {
    setBusy(true);
    const result = await ccall(messagingReportsDismiss({ path: { report_id: report.id } }));
    setBusy(false);
    if (!result.ok) {
      setMessage(errorText(result));
      return;
    }
    setMessage(t("cmDismissedToast"));
    feed.reload();
    refresh();
  }
  async function take() {
    if (!removing) return;
    setBusy(true);
    setError("");
    const result = await ccall(
      messagingMessagesRemove({
        path: { message_id: removing.message.id },
        body: { reason: reason.trim() },
      }),
    );
    setBusy(false);
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    setRemoving(null);
    setReason("");
    setMessage(t("cmRemovedToast"));
    feed.reload();
  }
  return (
    <Screen
      testID="reports"
      refreshing={false}
      onRefresh={feed.reload}
      overlay={
        <Snackbar message={message} onDismiss={() => setMessage("")} testID="reports-toast" />
      }
    >
      <SegmentedControl
        value={status}
        onChange={setStatus}
        segments={[
          { key: "open", label: t("cmReportsOpen"), testID: "reports-open" },
          { key: "removed", label: t("cmReportsRemoved"), testID: "reports-removed" },
          { key: "dismissed", label: t("cmReportsDismissed"), testID: "reports-dismissed" },
        ]}
      />
      <FeedList feed={feed} icon={MessageSquare} empty={t("cmNoReports")} testID="reports-list">
        {(rows) => (
          <>
            {rows.map((r) => (
              <SectionCard key={r.id} testID={`report-${r.id}`}>
                <Txt variant="caption" tone="secondary">
                  {t("cmReportLine", {
                    sender: r.message.sender?.name ?? "",
                    reporter: r.reporter?.name ?? "",
                  })}{" "}
                  · {stamp(r.created_at, zone)}
                </Txt>
                <Txt variant="body">
                  {r.message.deleted ? t("cmMessageDeleted") : r.message.body}
                </Txt>
                <Txt variant="secondary" tone="secondary">
                  {r.reason}
                </Txt>
                {r.status === "open" ? (
                  <View style={styles.actions}>
                    <Button
                      label={t("cmDismiss")}
                      kind="outlined"
                      fullWidth={false}
                      busy={busy}
                      onPress={() => void dismiss(r)}
                      testID={`report-dismiss-${r.id}`}
                    />
                    <Button
                      label={t("cmRemoveMessage")}
                      kind="danger"
                      fullWidth={false}
                      onPress={() => {
                        setError("");
                        setRemoving(r);
                      }}
                      testID={`report-remove-${r.id}`}
                    />
                  </View>
                ) : null}
              </SectionCard>
            ))}
          </>
        )}
      </FeedList>
      <ConfirmDialog
        visible={removing !== null}
        title={t("cmRemoveMessageTitle")}
        body={t("cmRemoveMessageBody")}
        confirmLabel={t("cmRemoveMessage")}
        danger
        busy={busy}
        error={error}
        confirmDisabled={!reason.trim()}
        onConfirm={() => void take()}
        onCancel={() => setRemoving(null)}
        testID="report-remove-confirm"
      >
        <TextField
          label={t("cmReason")}
          value={reason}
          onChangeText={setReason}
          testID="report-reason"
        />
      </ConfirmDialog>
    </Screen>
  );
}

const styles = StyleSheet.create({
  pad: { padding: space.lg, gap: space.md },
  flex: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  headerText: { flex: 1 },
  list: { flex: 1 },
  listContent: { padding: space.lg, gap: space.md },
  empty: { textAlign: "center", paddingVertical: space.x3 },
  bubbleRow: { flexDirection: "row" },
  mineRow: { justifyContent: "flex-end" },
  theirRow: { justifyContent: "flex-start" },
  bubble: {
    maxWidth: "85%",
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    padding: space.md,
    gap: space.xs,
  },
  quote: { borderLeftWidth: 3, paddingLeft: space.sm },
  attachments: { marginTop: space.xs },
  bubbleFoot: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.md,
  },
  composer: { padding: space.lg, gap: space.sm },
  banner: { flexDirection: "row", alignItems: "center", gap: space.sm },
  actions: { flexDirection: "row", alignItems: "center", gap: space.md },
  note: { padding: space.lg },
  muteRow: { paddingHorizontal: space.lg },
  history: { gap: space.xs, paddingVertical: space.sm },
  memberActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: space.sm,
    paddingHorizontal: space.lg,
  },
});
