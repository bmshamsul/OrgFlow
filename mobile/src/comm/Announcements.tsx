/** Announcements on the phone: the feed, an announcement with its acknowledgement and read report,
 * and the editor with its audience. The audience is the publisher's targeting, never access: the
 * server checks it again on every read. */
import {
  announcementsAcknowledge,
  announcementsArchive,
  announcementsAttachmentsAdd,
  announcementsAttachmentsRemove,
  announcementsCreate,
  announcementsDelete,
  announcementsGet,
  announcementsMarkRead,
  announcementsPublish,
  announcementsUnschedule,
  announcementsUpdate,
} from "@orgflow/api-client";
import { router, useLocalSearchParams } from "expo-router";
import { Megaphone, Pin, Plus } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { FormSheet } from "../admin/QuickCreate";
import { errorText, fieldErrors, useLoad, type Outcome } from "../admin/api";
import {
  branchOptions,
  departmentOptions,
  useBranches,
  useDepartments,
  useRoles,
} from "../admin/data";
import { can } from "../admin/permissions";
import { relativeTime } from "../format";
import { FileInput } from "../hr/FileInput";
import { AttachmentRow } from "../leave/Attachments";
import { notificationsOn } from "../features";
import { markNotificationsReadForLink, useUnread } from "../notifications/Unread";
import { useSession } from "../SessionContext";
import { t, type MessageKey } from "../strings";
import { space } from "../theme";
import { parseTime } from "../attendance/model";
import {
  Button,
  Chip,
  ConfirmDialog,
  ErrorText,
  Fab,
  FilterChip,
  ListGroup,
  ListRow,
  Notice,
  PageHeader,
  Picker,
  Screen,
  SectionCard,
  SegmentedControl,
  Skeleton,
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
  loadAnnouncementReport,
  loadAnnouncements,
  loadManagedAnnouncements,
  loadReaders,
} from "./api";
import {
  AddTarget,
  ChosenList,
  DateTimeField,
  FeedList,
  PersonSearch,
  TextBlocks,
  useRefreshOnFocus,
  useZone,
  usePageFeed,
} from "./Bits";
import {
  isoToParts,
  localToIso,
  momentText,
  type AnnouncementDetail,
  type AnnouncementReader,
  type AnnouncementRow,
  type AnnouncementStatus,
  type AnnouncementTarget,
  type TargetKind,
} from "./model";
import { useCommSummary } from "./Summary";

const TONE = {
  draft: "neutral",
  scheduled: "warning",
  published: "success",
  archived: "neutral",
} as const;

const statusLabel = (status: AnnouncementStatus) => t(`cmAnnStatus.${status}` as MessageKey);

// --- the list ----------------------------------------------------------------------------------

function AnnouncementItem({ item }: { item: AnnouncementRow }) {
  const waiting =
    item.requires_acknowledgement && !item.acknowledged && item.status === "published";
  const when = item.published_at ?? item.publish_at ?? item.created_at;
  return (
    <ListRow
      icon={item.pinned ? Pin : Megaphone}
      title={item.title}
      subtitle={[item.author?.name, relativeTime(when)].filter(Boolean).join(" · ")}
      trailing={
        item.status !== "published" ? (
          <StatusPill label={statusLabel(item.status)} tone={TONE[item.status]} />
        ) : waiting ? (
          <StatusPill label={t("cmNeedsAck")} tone="warning" />
        ) : !item.read ? (
          <StatusPill label={t("cmUnread")} tone="info" />
        ) : undefined
      }
      onPress={() => router.push({ pathname: "/announcement/[id]", params: { id: item.id } })}
      testID={`announcement-${item.id}`}
    />
  );
}

export function AnnouncementList() {
  const { me } = useSession();
  const access = commAccess(me);
  const [view, setView] = useState("mine");
  const [filter, setFilter] = useState("all");
  const [status, setStatus] = useState("");
  const [only, setOnly] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const managed = view === "managed";
  const feed = usePageFeed<AnnouncementRow>(
    (page) =>
      managed ? loadManagedAnnouncements(page, status, only) : loadAnnouncements(page, filter),
    `${view}|${filter}|${status}|${only}`,
    PAGE_SIZE,
  );
  useRefreshOnFocus(feed.reload);
  return (
    <Screen
      testID="announcements"
      refreshing={false}
      onRefresh={feed.reload}
      overlay={
        access.announcementsWrite ? (
          <Fab
            label={t("cmNewAnnouncement")}
            icon={Plus}
            onPress={() => router.push("/announcements/new")}
            testID="announcement-new"
          />
        ) : undefined
      }
    >
      {access.announcementsManage ? (
        <SegmentedControl
          value={view}
          onChange={setView}
          segments={[
            { key: "mine", label: t("cmForMe"), testID: "announcements-view-mine" },
            { key: "managed", label: t("cmAnnManaged"), testID: "announcements-view-managed" },
          ]}
        />
      ) : null}
      {managed ? (
        <View style={styles.filters}>
          <FilterChip
            label={t("cmStatusFilter")}
            value={status ? statusLabel(status as AnnouncementStatus) : null}
            onPress={() => setStatusOpen(true)}
            testID="announcements-status"
          />
          <FilterChip
            label={t("cmOnlyMine")}
            value={only ? t("cmOnlyMine") : null}
            onPress={() => setOnly(!only)}
            testID="announcements-only-mine"
          />
          <Picker
            visible={statusOpen}
            title={t("cmStatusFilter")}
            options={(["draft", "scheduled", "published", "archived"] as const).map((s) => ({
              key: s,
              label: statusLabel(s),
            }))}
            selected={status || null}
            clearLabel={t("cmAllStatuses")}
            onClose={() => setStatusOpen(false)}
            onSelect={(key) => {
              setStatusOpen(false);
              setStatus(key ?? "");
            }}
            testID="announcements-status-picker"
          />
        </View>
      ) : (
        <SegmentedControl
          value={filter}
          onChange={setFilter}
          segments={[
            { key: "all", label: t("cmAll"), testID: "announcements-filter-all" },
            { key: "unread", label: t("cmUnread"), testID: "announcements-filter-unread" },
            { key: "pending", label: t("cmToAcknowledge"), testID: "announcements-filter-pending" },
          ]}
        />
      )}
      <SectionCard padded={false}>
        <FeedList
          feed={feed}
          icon={Megaphone}
          empty={
            managed
              ? t("cmAnnManagedNone")
              : filter === "all"
                ? t("cmAnnNone")
                : t("cmAnnNoneFiltered")
          }
          emptyBody={managed ? undefined : t("cmAnnNoneBody")}
          testID="announcements-list"
        >
          {(rows) => (
            <ListGroup>
              {rows.map((a) => (
                <AnnouncementItem key={a.id} item={a} />
              ))}
            </ListGroup>
          )}
        </FeedList>
      </SectionCard>
    </Screen>
  );
}

// --- one announcement --------------------------------------------------------------------------

function ReadReport({ id, requiresAck }: { id: string; requiresAck: boolean }) {
  const [which, setWhich] = useState("all");
  const [whichOpen, setWhichOpen] = useState(false);
  const report = useLoad(() => loadAnnouncementReport(id), `report:${id}`);
  const readers = usePageFeed<AnnouncementReader>(
    (page) => loadReaders(id, which, page),
    `readers:${id}:${which}`,
    PAGE_SIZE,
  );
  const zone = useZone();
  const data = report.data;
  const choices = [
    { key: "all", label: t("cmAll") },
    { key: "read", label: t("cmRead") },
    { key: "unread", label: t("cmUnread") },
    ...(requiresAck
      ? [
          { key: "acknowledged", label: t("cmAcknowledged") },
          { key: "unacknowledged", label: t("cmNotAcknowledged") },
        ]
      : []),
  ];
  return (
    <SectionCard title={t("cmReadReport")} padded={false} testID="announcement-report">
      <View style={styles.pad}>
        <Txt variant="secondary" tone="secondary">
          {t("cmReadReportDescription")}
        </Txt>
        {data ? (
          <View style={styles.figures} testID="report-figures">
            <Txt variant="body" testID="report-audience">
              {t("cmAudience")}: {data.audience}
            </Txt>
            <Txt variant="body" testID="report-read">
              {t("cmRead")}: {data.read} {t("cmOfAudience", { count: data.audience })}
            </Txt>
            {requiresAck ? (
              <Txt variant="body" testID="report-acknowledged">
                {t("cmAcknowledged")}: {data.acknowledged}{" "}
                {t("cmOfAudience", { count: data.audience })}
              </Txt>
            ) : null}
          </View>
        ) : report.failed ? (
          <ErrorText>{t("loadFailed")}</ErrorText>
        ) : (
          <Skeleton height={48} />
        )}
      </View>
      {data && data.departments.length > 0 ? (
        <ListGroup>
          {data.departments.map((d) => (
            <ListRow
              key={d.department_id ?? "none"}
              title={d.department}
              subtitle={
                `${t("cmRead")} ${d.read}/${d.audience}` +
                (requiresAck ? ` · ${t("cmAcknowledged")} ${d.acknowledged}/${d.audience}` : "")
              }
              testID={`report-department-${d.department_id ?? "none"}`}
            />
          ))}
        </ListGroup>
      ) : null}
      <View style={styles.pad}>
        <FilterChip
          label={t("cmReaderFilter")}
          value={choices.find((c) => c.key === which)?.label ?? null}
          onPress={() => setWhichOpen(true)}
          testID="readers-filter"
        />
        <Picker
          visible={whichOpen}
          title={t("cmReaders")}
          options={choices}
          selected={which}
          onClose={() => setWhichOpen(false)}
          onSelect={(key) => {
            setWhichOpen(false);
            if (key) setWhich(key);
          }}
          testID="readers-filter-picker"
        />
      </View>
      <FeedList feed={readers} icon={Megaphone} empty={t("cmNoReaders")} testID="readers">
        {(rows) => (
          <ListGroup>
            {rows.map((r) => (
              <ListRow
                key={r.id}
                title={r.name}
                subtitle={[
                  r.department,
                  r.read_at
                    ? t("cmReadAt", { time: momentText(r.read_at, zone) })
                    : t("cmNotReadYet"),
                  requiresAck && r.acknowledged_at
                    ? t("cmAckAt", { time: momentText(r.acknowledged_at, zone) })
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                testID={`reader-${r.id}`}
              />
            ))}
          </ListGroup>
        )}
      </FeedList>
    </SectionCard>
  );
}

export function AnnouncementDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const key = String(id);
  const zone = useZone();
  const { refresh } = useCommSummary();
  const loaded = useLoad<AnnouncementDetail>(
    () => ccall<AnnouncementDetail>(announcementsGet({ path: { announcement_id: key } })),
    key,
  );
  const a = loaded.data;
  const marked = useRef(false);
  const needsRead = Boolean(a && a.status === "published" && !a.read);
  const reload = loaded.reload;
  useEffect(() => {
    if (!needsRead || marked.current) return;
    marked.current = true;
    void ccall(announcementsMarkRead({ path: { announcement_id: key } })).then(() => {
      refresh();
      reload();
    });
  }, [needsRead, key, refresh, reload]);
  useRefreshOnFocus(loaded.reload);
  // Its notification in the bell counts as read too, whichever way the screen was opened.
  const { me } = useSession();
  const unread = useUnread();
  const bellDone = useRef<string | null>(null);
  const bellOn = notificationsOn(me);
  const published = a?.status === "published";
  const refreshUnread = unread.refresh;
  useEffect(() => {
    if (!bellOn || !published || bellDone.current === key) return;
    bellDone.current = key;
    void markNotificationsReadForLink(`/announcements/${key}`).then((changed) => {
      if (changed) refreshUnread();
    });
  }, [bellOn, published, key, refreshUnread]);

  const [dialog, setDialog] = useState<"publish" | "archive" | "delete" | null>(null);
  const [scheduling, setScheduling] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [day, setDay] = useState("");
  const [time, setTime] = useState("09:00");

  if (!a)
    return (
      <Screen testID="announcement">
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

  async function run(action: () => Promise<Outcome<unknown>>, done: string, leave = false) {
    setBusy(true);
    setError("");
    const result = await action();
    setBusy(false);
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    setDialog(null);
    setScheduling(false);
    setMessage(done);
    refresh();
    if (leave) router.back();
    else loaded.reload();
  }

  const acknowledge = () =>
    run(
      () => ccall(announcementsAcknowledge({ path: { announcement_id: key } })),
      t("cmAcknowledgedToast"),
    );
  const publishNow = () =>
    run(
      () => ccall(announcementsPublish({ path: { announcement_id: key }, body: {} })),
      t("cmPublishedToast"),
    );
  const schedule = () => {
    const stamp = parseTime(time);
    if (!day || !stamp) {
      setError(t("cmTimeInvalid"));
      return Promise.resolve();
    }
    return run(
      () =>
        ccall(
          announcementsPublish({
            path: { announcement_id: key },
            body: { publish_at: localToIso(day, stamp, zone) },
          }),
        ),
      t("cmScheduledToast"),
    );
  };

  return (
    <Screen
      testID="announcement"
      refreshing={false}
      onRefresh={loaded.reload}
      overlay={
        <Snackbar message={message} onDismiss={() => setMessage("")} testID="announcement-toast" />
      }
    >
      <PageHeader icon={a.pinned ? Pin : Megaphone} title={a.title} testID="announcement-header">
        <StatusPill label={statusLabel(a.status)} tone={TONE[a.status]} />
        {a.pinned ? <Chip label={t("cmPinned")} /> : null}
        {a.is_expired ? <Chip label={t("cmExpired")} /> : null}
      </PageHeader>
      <SectionCard padded>
        <View style={styles.meta}>
          {a.author ? (
            <Txt variant="secondary" tone="secondary">
              {t("cmAuthor")} {a.author.name}
            </Txt>
          ) : null}
          {a.published_at ? (
            <Txt variant="secondary" tone="secondary">
              {t("cmPublishedAt")} {momentText(a.published_at, zone)}
            </Txt>
          ) : null}
          {a.status === "scheduled" && a.publish_at ? (
            <Txt variant="secondary" tone="secondary">
              {t("cmScheduledFor")} {momentText(a.publish_at, zone)}
            </Txt>
          ) : null}
          {a.expires_at ? (
            <Txt variant="secondary" tone="secondary">
              {t("cmExpires")} {momentText(a.expires_at, zone)}
            </Txt>
          ) : null}
        </View>
        <TextBlocks text={a.body} testID="announcement-body" />
      </SectionCard>
      {a.attachments.length > 0 ? (
        <SectionCard title={t("cmAttachments")} padded={false}>
          <ListGroup>
            {a.attachments.map((f) => (
              <AttachmentRow key={f.id} file={f} />
            ))}
          </ListGroup>
        </SectionCard>
      ) : null}
      {a.status === "published" && a.requires_acknowledgement ? (
        a.acknowledged ? (
          <Notice tone="info" testID="announcement-acknowledged">
            {t("cmYouAcknowledged", { time: momentText(a.acknowledged_at, zone) })}
          </Notice>
        ) : (
          <SectionCard>
            <Txt variant="body">{t("cmAckAsked")}</Txt>
            <Button
              label={t("cmAcknowledge")}
              busy={busy}
              onPress={() => void acknowledge()}
              testID="announcement-acknowledge"
            />
          </SectionCard>
        )
      ) : null}
      {a.targets.length > 0 ? (
        <SectionCard title={t("cmAudienceTargets")} padded={false}>
          <ListGroup>
            {a.targets.map((target) => (
              <ListRow
                key={`${target.kind}:${target.id}`}
                title={target.name}
                subtitle={t(`cmKind.${target.kind}` as MessageKey)}
              />
            ))}
          </ListGroup>
        </SectionCard>
      ) : a.audience === "organization" ? (
        <Txt variant="secondary" tone="secondary">
          {t("cmEveryoneBody")}
        </Txt>
      ) : null}
      {error && !dialog && !scheduling ? (
        <ErrorText testID="announcement-error">{error}</ErrorText>
      ) : null}
      {a.can_edit || a.can_publish || a.can_unschedule || a.can_archive || a.can_delete ? (
        <SectionCard>
          {a.can_edit ? (
            <Button
              label={t("cmEditAnnouncement")}
              kind="outlined"
              onPress={() => router.push({ pathname: "/announcements/edit", params: { id: key } })}
              testID="announcement-edit"
            />
          ) : null}
          {a.can_publish ? (
            <>
              <Button
                label={t("cmPublish")}
                onPress={() => {
                  setError("");
                  setDialog("publish");
                }}
                testID="announcement-publish"
              />
              <Button
                label={t("cmSchedule")}
                kind="outlined"
                onPress={() => {
                  setError("");
                  setScheduling(true);
                }}
                testID="announcement-schedule"
              />
            </>
          ) : null}
          {a.can_unschedule ? (
            <Button
              label={t("cmUnschedule")}
              kind="outlined"
              busy={busy}
              onPress={() =>
                void run(
                  () => ccall(announcementsUnschedule({ path: { announcement_id: key } })),
                  t("cmUnscheduledToast"),
                )
              }
              testID="announcement-unschedule"
            />
          ) : null}
          {a.can_archive ? (
            <Button
              label={t("cmArchive")}
              kind="outlined"
              onPress={() => {
                setError("");
                setDialog("archive");
              }}
              testID="announcement-archive"
            />
          ) : null}
          {a.can_delete ? (
            <Button
              label={t("cmDeleteDraft")}
              kind="danger"
              onPress={() => {
                setError("");
                setDialog("delete");
              }}
              testID="announcement-delete"
            />
          ) : null}
        </SectionCard>
      ) : null}
      {a.can_see_report ? <ReadReport id={key} requiresAck={a.requires_acknowledgement} /> : null}

      <ConfirmDialog
        visible={dialog === "publish"}
        title={t("cmPublishTitle")}
        body={t("cmPublishBody")}
        confirmLabel={t("cmPublish")}
        busy={busy}
        error={error}
        onConfirm={() => void publishNow()}
        onCancel={() => setDialog(null)}
        testID="announcement-publish-confirm"
      />
      <ConfirmDialog
        visible={dialog === "archive"}
        title={t("cmArchiveTitle")}
        body={t("cmArchiveBody")}
        confirmLabel={t("cmArchive")}
        busy={busy}
        error={error}
        onConfirm={() =>
          void run(
            () => ccall(announcementsArchive({ path: { announcement_id: key } })),
            t("cmArchivedToast"),
          )
        }
        onCancel={() => setDialog(null)}
        testID="announcement-archive-confirm"
      />
      <ConfirmDialog
        visible={dialog === "delete"}
        title={t("cmDeleteDraftTitle")}
        body={t("cmDeleteDraftBody")}
        confirmLabel={t("cmDeleteDraft")}
        danger
        busy={busy}
        error={error}
        onConfirm={() =>
          void run(
            () => ccall(announcementsDelete({ path: { announcement_id: key } })),
            t("cmDeletedToast"),
            true,
          )
        }
        onCancel={() => setDialog(null)}
        testID="announcement-delete-confirm"
      />
      <FormSheet
        visible={scheduling}
        title={t("cmSchedule")}
        onClose={() => setScheduling(false)}
        testID="announcement-schedule-sheet"
      >
        <Txt variant="secondary" tone="secondary">
          {t("cmTimesIn", { zone })}
        </Txt>
        <DateTimeField
          label={t("cmPublishDate")}
          day={day}
          time={time}
          onDay={setDay}
          onTime={setTime}
          testID="schedule"
        />
        {error ? <ErrorText>{error}</ErrorText> : null}
        <Button
          label={t("cmSchedule")}
          busy={busy}
          missing={!day ? t("missingDate") : null}
          onPress={() => void schedule()}
          testID="schedule-confirm"
        />
      </FormSheet>
    </Screen>
  );
}

// --- the editor --------------------------------------------------------------------------------

type Picked = Record<TargetKind, { id: string; name: string }[]>;
function pickedFrom(targets: AnnouncementTarget[]): Picked {
  const out: Picked = { department: [], branch: [], role: [], user: [] };
  for (const x of targets) out[x.kind].push({ id: x.id, name: x.name });
  return out;
}

function AttachmentsEditor({
  detail,
  onChanged,
}: {
  detail: AnnouncementDetail;
  onChanged: () => void;
}) {
  const [error, setError] = useState("");
  async function add(file: { id: string } | null) {
    if (!file) return;
    setError("");
    const result = await ccall(
      announcementsAttachmentsAdd({
        path: { announcement_id: detail.id },
        body: { file_id: file.id },
      }),
    );
    if (!result.ok) setError(errorText(result));
    else onChanged();
  }
  async function remove(fileId: string) {
    setError("");
    const result = await ccall(
      announcementsAttachmentsRemove({ path: { announcement_id: detail.id, file_id: fileId } }),
    );
    if (!result.ok) setError(errorText(result));
    else onChanged();
  }
  return (
    <SectionCard title={t("cmAttachments")} padded={false} testID="announcement-attachments">
      <ListGroup>
        {detail.attachments.map((f) => (
          <View key={f.id}>
            <AttachmentRow file={f} />
            <View style={styles.rowAction}>
              <Button
                label={t("cmRemove")}
                kind="text"
                fullWidth={false}
                onPress={() => void remove(f.id)}
                testID={`announcement-attachment-remove-${f.id}`}
              />
            </View>
          </View>
        ))}
      </ListGroup>
      <View style={styles.pad}>
        <FileInput
          label={t("cmAttach")}
          purpose="announcements.attachment"
          value={null}
          onChange={(file) => void add(file)}
          testID="announcement-attachment-input"
        />
        {error ? <ErrorText>{error}</ErrorText> : null}
      </View>
    </SectionCard>
  );
}

export function AnnouncementEditor() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const key = id ? String(id) : "";
  const loaded = useLoad<AnnouncementDetail>(
    () => ccall<AnnouncementDetail>(announcementsGet({ path: { announcement_id: key } })),
    `edit:${key}`,
    Boolean(key),
  );
  if (key && !loaded.data)
    return (
      <Screen testID="announcement-editor">
        {loaded.failed ? <ErrorText>{t("loadFailed")}</ErrorText> : <Skeleton height={200} />}
      </Screen>
    );
  return <EditorForm existing={loaded.data} reload={loaded.reload} />;
}

function EditorForm({
  existing,
  reload,
}: {
  existing: AnnouncementDetail | null;
  reload: () => void;
}) {
  const { me } = useSession();
  const access = commAccess(me);
  const zone = useZone();
  const { refresh } = useCommSummary();
  const live = existing?.status === "published";
  const everywhere = access.publishEverywhere;
  const [title, setTitle] = useState(existing?.title ?? "");
  const [body, setBody] = useState(existing?.body ?? "");
  const [audience, setAudience] = useState<string>(
    existing?.audience ?? (everywhere ? "organization" : "targeted"),
  );
  const [picked, setPicked] = useState<Picked>(pickedFrom(existing?.targets ?? []));
  const [pinned, setPinned] = useState(existing?.pinned ?? false);
  const [ack, setAck] = useState(existing?.requires_acknowledgement ?? false);
  const startExpiry = isoToParts(existing?.expires_at, zone);
  const [expiryDay, setExpiryDay] = useState(startExpiry.day);
  const [expiryTime, setExpiryTime] = useState(startExpiry.time || "17:00");
  const [mode, setMode] = useState("now");
  const [whenDay, setWhenDay] = useState("");
  const [whenTime, setWhenTime] = useState("09:00");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const departments = useDepartments();
  const branches = useBranches();
  const rolesAllowed = everywhere && can(me, "accounts.role.view");
  const roles = useRoles(rolesAllowed);
  const peopleAllowed = can(me, "people.employee.view");
  const unlocked = !live;

  const add = (kind: TargetKind, id: string, name: string) =>
    setPicked((c) =>
      c[kind].some((x) => x.id === id) ? c : { ...c, [kind]: [...c[kind], { id, name }] },
    );
  const drop = (kind: TargetKind, id: string) =>
    setPicked((c) => ({ ...c, [kind]: c[kind].filter((x) => x.id !== id) }));
  const taken = (kind: TargetKind) => new Set(picked[kind].map((x) => x.id));
  const nothingChosen =
    audience === "targeted" && Object.values(picked).every((x) => x.length === 0);

  async function save(publish: boolean) {
    setError("");
    setErrors({});
    const stamp = parseTime(expiryTime);
    if (expiryDay && !stamp) {
      setErrors({ expires_at: t("cmTimeInvalid") });
      return;
    }
    let publishAt: string | null = null;
    if (publish && mode === "later") {
      const at = parseTime(whenTime);
      if (!whenDay || !at) {
        setError(t("cmTimeInvalid"));
        return;
      }
      publishAt = localToIso(whenDay, at, zone);
    }
    const payload = {
      title,
      body,
      pinned,
      expires_at: expiryDay && stamp ? localToIso(expiryDay, stamp, zone) : null,
      ...(live
        ? {}
        : {
            audience: audience as "organization" | "targeted",
            requires_acknowledgement: ack,
            targets:
              audience === "targeted"
                ? (
                    Object.entries(picked) as [TargetKind, { id: string; name: string }[]][]
                  ).flatMap(([kind, items]) => items.map((x) => ({ kind, id: x.id })))
                : [],
          }),
    };
    setBusy(true);
    const saved = existing
      ? await ccall<AnnouncementDetail>(
          announcementsUpdate({ path: { announcement_id: existing.id }, body: payload }),
        )
      : await ccall<AnnouncementDetail>(announcementsCreate({ body: payload }));
    if (!saved.ok) {
      setBusy(false);
      setErrors(fieldErrors(saved));
      setError(errorText(saved));
      return;
    }
    if (publish) {
      const made = await ccall(
        announcementsPublish({
          path: { announcement_id: saved.data.id },
          body: publishAt ? { publish_at: publishAt } : {},
        }),
      );
      if (!made.ok) {
        setBusy(false);
        setError(errorText(made));
        // The draft is saved; the person can fix the problem and publish from the draft.
        router.replace({ pathname: "/announcement/[id]", params: { id: saved.data.id } });
        return;
      }
    }
    setBusy(false);
    refresh();
    router.replace({ pathname: "/announcement/[id]", params: { id: saved.data.id } });
  }

  return (
    <Screen testID="announcement-editor">
      {error ? <ErrorText testID="announcement-editor-error">{error}</ErrorText> : null}
      <SectionCard>
        <TextField
          label={t("cmTitle")}
          value={title}
          maxLength={200}
          onChangeText={setTitle}
          error={errors.title}
          testID="announcement-title"
        />
        <TextField
          label={t("cmText")}
          value={body}
          multiline
          maxLength={10000}
          helper={t("cmTextHint")}
          onChangeText={setBody}
          error={errors.body}
          numberOfLines={8}
          textAlignVertical="top"
          testID="announcement-text"
        />
      </SectionCard>
      <SectionCard title={t("cmAudience")}>
        {live ? (
          <Txt variant="secondary" tone="secondary">
            {t("cmAudienceFixed")}
          </Txt>
        ) : null}
        {everywhere ? (
          <SegmentedControl
            value={audience}
            onChange={(v) => unlocked && setAudience(v)}
            segments={[
              { key: "organization", label: t("cmEveryone"), testID: "audience-everyone" },
              { key: "targeted", label: t("cmSelected"), testID: "audience-selected" },
            ]}
          />
        ) : null}
        {audience === "targeted" ? (
          <View style={styles.audience}>
            <AddTarget
              label={t("cmAddDepartment")}
              options={departmentOptions(departments.data).filter(
                (o) => !taken("department").has(o.key),
              )}
              onPick={(k, n) => add("department", k, n)}
              disabled={!unlocked}
              testID="add-department"
            />
            <ChosenList
              items={picked.department}
              onRemove={(k) => unlocked && drop("department", k)}
              testID="chosen-department"
            />
            <AddTarget
              label={t("cmAddBranch")}
              options={branchOptions(branches.data).filter((o) => !taken("branch").has(o.key))}
              onPick={(k, n) => add("branch", k, n)}
              disabled={!unlocked}
              testID="add-branch"
            />
            <ChosenList
              items={picked.branch}
              onRemove={(k) => unlocked && drop("branch", k)}
              testID="chosen-branch"
            />
            {rolesAllowed ? (
              <>
                <AddTarget
                  label={t("cmAddAccessLevel")}
                  options={(roles.data ?? [])
                    .filter((r) => !taken("role").has(r.id))
                    .map((r) => ({ key: r.id, label: r.name }))}
                  onPick={(k, n) => add("role", k, n)}
                  disabled={!unlocked}
                  testID="add-role"
                />
                <ChosenList
                  items={picked.role}
                  onRemove={(k) => unlocked && drop("role", k)}
                  testID="chosen-role"
                />
              </>
            ) : null}
            {peopleAllowed ? (
              <>
                <PersonSearch
                  label={t("cmAddPerson")}
                  source="employees"
                  exclude={taken("user")}
                  onPick={(p) => unlocked && add("user", p.id, p.name)}
                  disabled={!unlocked}
                  testID="add-user"
                />
                <ChosenList
                  items={picked.user}
                  onRemove={(k) => unlocked && drop("user", k)}
                  testID="chosen-user"
                />
              </>
            ) : null}
            {nothingChosen ? (
              <Txt variant="secondary" tone="secondary">
                {t("cmChooseAudience")}
              </Txt>
            ) : null}
            {errors.targets ? <ErrorText>{errors.targets}</ErrorText> : null}
          </View>
        ) : (
          <Txt variant="secondary" tone="secondary">
            {t("cmEveryoneBody")}
          </Txt>
        )}
      </SectionCard>
      <SectionCard>
        <SwitchRow
          label={t("cmPinIt")}
          value={pinned}
          onChange={setPinned}
          testID="announcement-pinned"
        />
        <SwitchRow
          label={t("cmRequireAck")}
          value={ack}
          onChange={(v) => unlocked && setAck(v)}
          testID="announcement-require-ack"
        />
        <Txt variant="secondary" tone="secondary">
          {t("cmTimesIn", { zone })}
        </Txt>
        <DateTimeField
          label={t("cmExpiresOn")}
          day={expiryDay}
          time={expiryTime}
          onDay={setExpiryDay}
          onTime={setExpiryTime}
          error={errors.expires_at}
          timeError={errors.expires_at}
          testID="announcement-expires"
        />
        <Txt variant="secondary" tone="secondary">
          {t("cmExpiresHint")}
        </Txt>
        {expiryDay ? (
          <Button
            label={t("cmClear")}
            kind="text"
            fullWidth={false}
            onPress={() => setExpiryDay("")}
            testID="announcement-expires-clear"
          />
        ) : null}
      </SectionCard>
      {existing ? (
        <AttachmentsEditor detail={existing} onChanged={reload} />
      ) : (
        <Txt variant="secondary" tone="secondary">
          {t("cmAttachAfterSave")}
        </Txt>
      )}
      {!live ? (
        <SectionCard title={t("cmPublishWhen")}>
          <SegmentedControl
            value={mode}
            onChange={setMode}
            segments={[
              { key: "now", label: t("cmPublishNow"), testID: "publish-now" },
              { key: "later", label: t("cmSchedule"), testID: "publish-later" },
            ]}
          />
          {mode === "later" ? (
            <DateTimeField
              label={t("cmPublishDate")}
              day={whenDay}
              time={whenTime}
              onDay={setWhenDay}
              onTime={setWhenTime}
              testID="announcement-publish-at"
            />
          ) : null}
        </SectionCard>
      ) : null}
      <Button
        label={live ? t("save") : t("cmSaveDraft")}
        kind={live ? "filled" : "outlined"}
        busy={busy}
        missing={
          !title.trim()
            ? t("missingTitle")
            : !body.trim()
              ? t("missingBody")
              : audience === "targeted" && nothingChosen && !live
                ? t("missingAudience")
                : null
        }
        onPress={() => void save(false)}
        testID="announcement-save"
      />
      {!live ? (
        <Button
          label={mode === "later" ? t("cmSchedule") : t("cmPublish")}
          busy={busy}
          missing={
            !title.trim()
              ? t("missingTitle")
              : !body.trim()
                ? t("missingBody")
                : nothingChosen
                  ? t("missingAudience")
                  : null
          }
          onPress={() => void save(true)}
          testID="announcement-publish-now"
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  filters: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  pad: { padding: space.lg, gap: space.md },
  meta: { gap: space.xs, marginBottom: space.md },
  figures: { gap: space.xs },
  audience: { gap: space.md },
  rowAction: { alignItems: "flex-end", paddingHorizontal: space.lg, paddingBottom: space.sm },
});
