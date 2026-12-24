/** Documents on the phone: folders (a subfolder follows the folder above until it sets its own
 * access), documents with their versions, upload, opening a file through the system share sheet and
 * the access editor. Downloads from a confidential folder are recorded by the server. */
import {
  documentsDocumentsCreate,
  documentsDocumentsDelete,
  documentsDocumentsUpdate,
  documentsDownload,
  documentsFoldersCreate,
  documentsFoldersDelete,
  documentsFoldersSetAccess,
  documentsFoldersUpdate,
  documentsVersionsAdd,
} from "@orgflow/api-client";
import { router, useLocalSearchParams } from "expo-router";
import {
  File as FileIcon,
  Folder,
  FolderPlus,
  Lock,
  Plus,
  Shield,
  Upload,
} from "lucide-react-native";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { useParamSearch } from "../paramState";
import { FormSheet } from "../admin/QuickCreate";
import { call, errorText, fieldErrors, useLoad } from "../admin/api";
import {
  branchOptions,
  departmentOptions,
  useBranches,
  useDepartments,
  useRoles,
} from "../admin/data";
import { can } from "../admin/permissions";
import { canShowHere, shareDownloaded, sizeText, type UploadedFile } from "../files";
import { FileViewerModal, watermarkText } from "../viewer/FileViewerModal";
import { FileInput } from "../hr/FileInput";
import { useSession } from "../SessionContext";
import { t, type MessageKey } from "../strings";
import { space } from "../theme";
import {
  Button,
  Chip,
  ConfirmDialog,
  EmptyState,
  ErrorText,
  Fab,
  ListGroup,
  ListRow,
  Notice,
  PageHeader,
  Picker,
  PickerField,
  Screen,
  SearchField,
  SectionCard,
  SegmentedControl,
  Skeleton,
  SkeletonRows,
  Snackbar,
  SwitchRow,
  TextField,
  Txt,
} from "../ui";
import { useSettled } from "../work/Bits";
import { commAccess } from "./access";
import {
  PAGE_SIZE,
  ccall,
  findDocuments,
  loadDocument,
  loadFolder,
  loadFolderDocuments,
  loadFolders,
} from "./api";
import {
  AddTarget,
  ChosenList,
  FeedList,
  PersonSearch,
  useRefreshOnFocus,
  usePageFeed,
  useZone,
} from "./Bits";
import {
  momentText,
  type AccessKind,
  type AccessLevel,
  type DocumentDetail,
  type DocumentRow,
  type FolderDetail,
  type FolderRow,
} from "./model";

const openFolder = (id: string) =>
  router.push({ pathname: "/documents/folder/[id]", params: { id } });
const openDocument = (id: string) =>
  router.push({ pathname: "/documents/document/[id]", params: { id } });

function FolderItem({ folder }: { folder: FolderRow }) {
  return (
    <ListRow
      icon={folder.is_confidential ? Lock : Folder}
      title={folder.name}
      subtitle={t("cmDocumentCount", { count: folder.document_count })}
      onPress={() => openFolder(folder.id)}
      testID={`folder-${folder.id}`}
    />
  );
}

function DocumentItem({ doc }: { doc: DocumentRow }) {
  return (
    <ListRow
      icon={FileIcon}
      title={doc.title}
      subtitle={[
        `v${doc.current_number}`,
        sizeText(doc.size),
        doc.folder ?? undefined,
        doc.uploaded_by?.name,
      ]
        .filter(Boolean)
        .join(" · ")}
      onPress={() => openDocument(doc.id)}
      testID={`document-${doc.id}`}
    />
  );
}

// --- a folder form -----------------------------------------------------------------------------

function FolderForm({
  visible,
  parent,
  existing,
  onClose,
  onSaved,
}: {
  visible: boolean;
  parent: FolderDetail | null;
  existing: FolderDetail | null;
  onClose: () => void;
  onSaved: (id: string, created: boolean) => void;
}) {
  const departments = useDepartments(visible && !parent && !existing);
  const [name, setName] = useState(existing?.name ?? "");
  const [department, setDepartment] = useState(existing?.department_id ?? "");
  const [departmentOpen, setDepartmentOpen] = useState(false);
  const [confidential, setConfidential] = useState(existing?.is_confidential ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const options = departmentOptions(departments.data);
  async function save() {
    setBusy(true);
    setError("");
    setErrors({});
    const result = existing
      ? await ccall<FolderDetail>(
          documentsFoldersUpdate({
            path: { folder_id: existing.id },
            body: { name, is_confidential: confidential },
          }),
        )
      : await ccall<FolderDetail>(
          documentsFoldersCreate({
            body: {
              name,
              parent_id: parent?.id ?? null,
              department_id: parent ? undefined : department || null,
              is_confidential: confidential,
            },
          }),
        );
    setBusy(false);
    if (!result.ok) {
      setErrors(fieldErrors(result));
      setError(errorText(result));
      return;
    }
    onSaved(result.data.id, !existing);
  }
  return (
    <FormSheet
      visible={visible}
      title={existing ? t("cmRenameFolder") : parent ? t("cmNewSubfolder") : t("cmNewFolder")}
      onClose={onClose}
      testID="folder-form"
    >
      {error && Object.keys(errors).length === 0 ? <ErrorText>{error}</ErrorText> : null}
      <TextField
        label={t("cmFolderName")}
        value={name}
        maxLength={120}
        onChangeText={setName}
        error={errors.name}
        testID="folder-name"
      />
      {!parent && !existing ? (
        <>
          <PickerField
            label={t("cmFolderDepartment")}
            value={options.find((o) => o.key === department)?.label}
            placeholder={t("cmNoDepartment")}
            helper={t("cmFolderDepartmentHint")}
            error={errors.department_id}
            onPress={() => setDepartmentOpen(true)}
            testID="folder-department"
          />
          <Picker
            visible={departmentOpen}
            title={t("cmFolderDepartment")}
            options={options}
            selected={department || null}
            clearLabel={t("cmNoDepartment")}
            onClose={() => setDepartmentOpen(false)}
            onSelect={(key) => {
              setDepartmentOpen(false);
              setDepartment(key ?? "");
            }}
            testID="folder-department-picker"
          />
        </>
      ) : null}
      <SwitchRow
        label={t("cmConfidential")}
        help={t("cmConfidentialHint")}
        value={confidential}
        onChange={setConfidential}
        testID="folder-confidential"
      />
      <Button
        label={t("save")}
        busy={busy}
        missing={!name.trim() ? t("missingName") : null}
        onPress={() => void save()}
        testID="folder-save"
      />
    </FormSheet>
  );
}

// --- upload ------------------------------------------------------------------------------------

function UploadSheet({
  visible,
  folderId,
  onClose,
  onDone,
}: {
  visible: boolean;
  folderId: string;
  onClose: () => void;
  onDone: (id: string) => void;
}) {
  const [file, setFile] = useState<UploadedFile | null>(null);
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  async function send() {
    if (!file) return;
    setBusy(true);
    setError("");
    setErrors({});
    const result = await ccall<DocumentDetail>(
      documentsDocumentsCreate({
        path: { folder_id: folderId },
        body: { title: title.trim() || undefined, file_id: file.id, note },
      }),
    );
    setBusy(false);
    if (!result.ok) {
      setErrors(fieldErrors(result));
      setError(errorText(result));
      return;
    }
    onDone(result.data.id);
  }
  return (
    <FormSheet
      visible={visible}
      title={t("cmUploadDocument")}
      onClose={onClose}
      testID="upload-sheet"
    >
      <FileInput
        label={t("cmAttach")}
        purpose="documents.file"
        value={file}
        onChange={(f) => {
          setFile(f);
          if (f && !title) setTitle(f.name.replace(/\.[^.]+$/, ""));
        }}
        onBusy={setUploading}
        error={errors.file_id}
        testID="upload-file"
      />
      <TextField
        label={t("cmDocumentTitle")}
        value={title}
        maxLength={200}
        onChangeText={setTitle}
        error={errors.title}
        testID="upload-title"
      />
      <TextField
        label={t("cmVersionNote")}
        value={note}
        onChangeText={setNote}
        testID="upload-note"
      />
      {error && Object.keys(errors).length === 0 ? <ErrorText>{error}</ErrorText> : null}
      <Button
        label={t("cmUploadDocument")}
        icon={Upload}
        busy={busy}
        missing={!file ? t("missingFile") : null}
        disabled={uploading}
        onPress={() => void send()}
        testID="upload-send"
      />
    </FormSheet>
  );
}

// --- the access editor -------------------------------------------------------------------------

type Draft = { kind: AccessKind; id: string | null; name: string; level: AccessLevel };
const KINDS: AccessKind[] = ["department", "branch", "role", "user", "everyone"];

function AccessSheet({
  visible,
  folder,
  onClose,
  onSaved,
}: {
  visible: boolean;
  folder: FolderDetail;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { me } = useSession();
  const departments = useDepartments(visible);
  const branches = useBranches(visible);
  const rolesAllowed = can(me, "accounts.role.view");
  const roles = useRoles(rolesAllowed && visible);
  const sub = Boolean(folder.parent_id);
  const [mode, setMode] = useState<"inherit" | "own">(folder.access_mode);
  const [entries, setEntries] = useState<Draft[]>(
    (folder.entries ?? []).map((e) => ({ kind: e.kind, id: e.id, name: e.name, level: e.level })),
  );
  const [kind, setKind] = useState<AccessKind>("department");
  const [kindOpen, setKindOpen] = useState(false);
  const [level, setLevel] = useState<AccessLevel>("view");
  const [levelOpen, setLevelOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const own = mode === "own" || !sub;
  const kinds = KINDS.filter(
    (k) => (k !== "role" || rolesAllowed) && (k !== "user" || can(me, "people.employee.view")),
  );
  const levels: AccessLevel[] =
    kind === "everyone" ? ["view_only", "view", "edit"] : ["view_only", "view", "edit", "manage"];
  const levelLabel = (l: AccessLevel) => t(`cmLevel.${l}` as MessageKey);

  const add = (entry: Draft) =>
    // The same person, department, branch or access level is listed once, at the last level chosen.
    setEntries((all) => [
      ...all.filter((e) => !(e.kind === entry.kind && e.id === entry.id)),
      entry,
    ]);

  async function save() {
    setBusy(true);
    setError("");
    const result = await ccall(
      documentsFoldersSetAccess({
        path: { folder_id: folder.id },
        body: {
          mode: sub ? mode : "own",
          entries: own
            ? entries.map((e) => ({ kind: e.kind, id: e.id ?? undefined, level: e.level }))
            : [],
        },
      }),
    );
    setBusy(false);
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    onSaved();
  }
  const effectiveLevel = levels.includes(level) ? level : "view";
  return (
    <FormSheet
      visible={visible}
      title={t("cmFolderAccess", { name: folder.name })}
      onClose={onClose}
      testID="access-sheet"
    >
      {error ? <ErrorText testID="access-error">{error}</ErrorText> : null}
      {sub ? (
        <>
          <Txt variant="label" tone="secondary">
            {t("cmAccessMode")}
          </Txt>
          <SegmentedControl
            value={mode}
            onChange={(v) => setMode(v as "inherit" | "own")}
            segments={[
              {
                key: "inherit",
                label: t("cmInheritFrom", {
                  name: folder.inherited_from?.name ?? t("cmFolderAbove"),
                }),
                testID: "access-mode-inherit",
              },
              { key: "own", label: t("cmOwnAccess"), testID: "access-mode-own" },
            ]}
          />
        </>
      ) : null}
      {own ? (
        <>
          {folder.department_default ? (
            <Txt variant="secondary" tone="secondary">
              {t("cmDepartmentDefault")}
            </Txt>
          ) : null}
          <Txt variant="label" tone="secondary">
            {t("cmAccessEntries")}
          </Txt>
          {entries.length === 0 ? (
            <Txt variant="secondary" tone="secondary">
              {t("cmNoAccessEntries")}
            </Txt>
          ) : (
            <ChosenList
              items={entries.map((e, i) => ({
                id: String(i),
                name: e.name || t("cmKindOf.everyone"),
                detail: `${t(`cmKindOf.${e.kind}` as MessageKey)} · ${levelLabel(e.level)}`,
              }))}
              onRemove={(i) => setEntries((all) => all.filter((_, at) => String(at) !== i))}
              testID="access-entry"
            />
          )}
          <PickerField
            label={t("cmGiveAccessTo")}
            value={t(`cmKindOf.${kind}` as MessageKey)}
            onPress={() => setKindOpen(true)}
            testID="access-kind"
          />
          <Picker
            visible={kindOpen}
            title={t("cmGiveAccessTo")}
            options={kinds.map((k) => ({ key: k, label: t(`cmKindOf.${k}` as MessageKey) }))}
            selected={kind}
            onClose={() => setKindOpen(false)}
            onSelect={(key) => {
              setKindOpen(false);
              if (key) setKind(key as AccessKind);
            }}
            testID="access-kind-picker"
          />
          <PickerField
            label={t("cmAccessLevel")}
            value={levelLabel(effectiveLevel)}
            onPress={() => setLevelOpen(true)}
            testID="access-level"
          />
          <Picker
            visible={levelOpen}
            title={t("cmAccessLevel")}
            options={levels.map((l) => ({ key: l, label: levelLabel(l) }))}
            selected={effectiveLevel}
            onClose={() => setLevelOpen(false)}
            onSelect={(key) => {
              setLevelOpen(false);
              if (key) setLevel(key as AccessLevel);
            }}
            testID="access-level-picker"
          />
          {kind === "department" ? (
            <AddTarget
              label={t("cmAddEntry")}
              options={departmentOptions(departments.data)}
              onPick={(id, name) => add({ kind, id, name, level: effectiveLevel })}
              disabled={false}
              testID="access-add-department"
            />
          ) : kind === "branch" ? (
            <AddTarget
              label={t("cmAddEntry")}
              options={branchOptions(branches.data)}
              onPick={(id, name) => add({ kind, id, name, level: effectiveLevel })}
              disabled={false}
              testID="access-add-branch"
            />
          ) : kind === "role" ? (
            <AddTarget
              label={t("cmAddEntry")}
              options={(roles.data ?? []).map((r) => ({ key: r.id, label: r.name }))}
              onPick={(id, name) => add({ kind, id, name, level: effectiveLevel })}
              disabled={false}
              testID="access-add-role"
            />
          ) : kind === "user" ? (
            <PersonSearch
              label={t("cmAddEntry")}
              source="employees"
              onPick={(p) => add({ kind, id: p.id, name: p.name, level: effectiveLevel })}
              testID="access-add-user"
            />
          ) : (
            <Button
              label={t("cmAddEveryone")}
              kind="outlined"
              onPress={() => add({ kind: "everyone", id: null, name: "", level: effectiveLevel })}
              testID="access-add-everyone"
            />
          )}
        </>
      ) : null}
      <Button label={t("save")} busy={busy} onPress={() => void save()} testID="access-save" />
    </FormSheet>
  );
}

// --- the start page and a folder ---------------------------------------------------------------

function SearchResults({ q }: { q: string }) {
  const found = usePageFeed<DocumentRow>((page) => findDocuments(q, page), `find:${q}`, PAGE_SIZE);
  return (
    <SectionCard padded={false}>
      <FeedList feed={found} icon={FileIcon} empty={t("cmNoDocumentsFound")} testID="document-hits">
        {(rows) => (
          <ListGroup>
            {rows.map((d) => (
              <DocumentItem key={d.id} doc={d} />
            ))}
          </ListGroup>
        )}
      </FeedList>
    </SectionCard>
  );
}

export function DocumentsHome() {
  const { me } = useSession();
  const access = commAccess(me);
  const [typed, setTyped] = useParamSearch("q");
  const q = useSettled(typed);
  const folders = useLoad<FolderRow[]>(() => loadFolders(null), "folders:root");
  useRefreshOnFocus(folders.reload);
  const [creating, setCreating] = useState(false);
  return (
    <Screen
      testID="documents"
      refreshing={false}
      onRefresh={folders.reload}
      overlay={
        access.folderCreate ? (
          <Fab
            label={t("cmNewFolder")}
            icon={FolderPlus}
            onPress={() => setCreating(true)}
            testID="folder-new"
          />
        ) : undefined
      }
    >
      <SearchField
        value={typed}
        onChangeText={setTyped}
        placeholder={t("cmSearchDocuments")}
        testID="documents-search"
      />
      {q.length >= 2 ? (
        <SearchResults q={q} />
      ) : (
        <SectionCard title={t("cmFolders")} padded={false}>
          {!folders.data ? (
            folders.failed ? (
              <View style={styles.pad}>
                <ErrorText>{t("loadFailed")}</ErrorText>
                <Button label={t("retry")} kind="outlined" onPress={folders.reload} />
              </View>
            ) : (
              <SkeletonRows count={3} />
            )
          ) : folders.data.length === 0 ? (
            <EmptyState
              icon={Folder}
              title={t("cmNoFolders")}
              body={t("cmNoFoldersBody")}
              testID="folders-empty"
              action={
                access.folderCreate
                  ? { label: t("cmNewFolder"), onPress: () => setCreating(true) }
                  : undefined
              }
            />
          ) : (
            <ListGroup>
              {folders.data.map((f) => (
                <FolderItem key={f.id} folder={f} />
              ))}
            </ListGroup>
          )}
        </SectionCard>
      )}
      <FolderForm
        key={`new-${creating}`}
        visible={creating}
        parent={null}
        existing={null}
        onClose={() => setCreating(false)}
        onSaved={(id) => {
          setCreating(false);
          openFolder(id);
        }}
      />
    </Screen>
  );
}

export function FolderScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const key = String(id);
  const folder = useLoad<FolderDetail>(() => loadFolder(key), `folder:${key}`);
  const subs = useLoad<FolderRow[]>(() => loadFolders(key), `subfolders:${key}`);
  // The administration right shows the folder and its access, never its documents (404).
  const docs = usePageFeed<DocumentRow>(
    (page) => loadFolderDocuments(key, page),
    `folder-docs:${key}`,
    PAGE_SIZE,
    folder.data?.can_read === true,
  );
  const reloadAll = () => {
    folder.reload();
    subs.reload();
    docs.reload();
  };
  const [sheet, setSheet] = useState<"upload" | "sub" | "rename" | "access" | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const f = folder.data;
  useRefreshOnFocus(reloadAll);
  if (!f)
    return (
      <Screen testID="folder">
        {folder.failed ? (
          <>
            <ErrorText>{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={folder.reload} />
          </>
        ) : (
          <Skeleton height={200} />
        )}
      </Screen>
    );
  async function remove() {
    setBusy(true);
    setError("");
    const result = await ccall(documentsFoldersDelete({ path: { folder_id: key } }));
    setBusy(false);
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    setConfirm(false);
    router.back();
  }
  return (
    <Screen
      testID="folder"
      refreshing={false}
      onRefresh={reloadAll}
      overlay={
        <>
          {f.can_upload ? (
            <Fab
              label={t("cmUploadDocument")}
              icon={Plus}
              onPress={() => setSheet("upload")}
              testID="document-upload"
            />
          ) : null}
          <Snackbar message={message} onDismiss={() => setMessage("")} testID="folder-toast" />
        </>
      }
    >
      <PageHeader
        icon={f.is_confidential ? Lock : Folder}
        title={f.name}
        subtitle={f.path.map((p) => p.name).join(" › ")}
        testID="folder-header"
      >
        <Chip label={t(`cmLevelMine.${f.my_level || "none"}` as MessageKey)} />
        {f.is_confidential ? <Chip label={t("cmConfidential")} icon={Lock} /> : null}
      </PageHeader>
      {f.can_create_folder || f.can_set_access || f.can_delete ? (
        <SectionCard>
          {f.can_create_folder ? (
            <Button
              label={t("cmNewSubfolder")}
              kind="outlined"
              icon={FolderPlus}
              onPress={() => setSheet("sub")}
              testID="folder-new-sub"
            />
          ) : null}
          {f.can_set_access ? (
            <>
              <Button
                label={t("cmManageAccess")}
                kind="outlined"
                icon={Shield}
                onPress={() => setSheet("access")}
                testID="folder-access"
              />
              <Button
                label={t("cmRenameFolder")}
                kind="outlined"
                onPress={() => setSheet("rename")}
                testID="folder-rename"
              />
            </>
          ) : null}
          {f.can_delete ? (
            <Button
              label={t("cmDeleteFolder")}
              kind="danger"
              onPress={() => {
                setError("");
                setConfirm(true);
              }}
              testID="folder-delete"
            />
          ) : null}
        </SectionCard>
      ) : null}
      {subs.data && subs.data.length > 0 ? (
        <SectionCard title={t("cmSubfolders")} padded={false}>
          <ListGroup>
            {subs.data.map((s) => (
              <FolderItem key={s.id} folder={s} />
            ))}
          </ListGroup>
        </SectionCard>
      ) : null}
      <SectionCard title={t("cmDocumentsList")} padded={false}>
        {!f.can_read ? (
          <Notice>{`${t("cmNoReadAccess")}. ${t("cmNoReadAccessBody")}`}</Notice>
        ) : (
          <FeedList
            feed={docs}
            icon={FileIcon}
            empty={t("cmNoDocuments")}
            emptyBody={f.can_upload ? t("cmNoDocumentsUpload") : undefined}
            emptyAction={
              f.can_upload
                ? { label: t("cmUploadDocument"), onPress: () => setSheet("upload") }
                : undefined
            }
            testID="folder-documents"
          >
            {(rows) => (
              <ListGroup>
                {rows.map((d) => (
                  <DocumentItem key={d.id} doc={d} />
                ))}
              </ListGroup>
            )}
          </FeedList>
        )}
      </SectionCard>
      <UploadSheet
        key={`up-${sheet === "upload"}`}
        visible={sheet === "upload"}
        folderId={key}
        onClose={() => setSheet(null)}
        onDone={(docId) => {
          setSheet(null);
          setMessage(t("cmUploadedToast"));
          reloadAll();
          openDocument(docId);
        }}
      />
      <FolderForm
        key={`sub-${sheet === "sub"}`}
        visible={sheet === "sub"}
        parent={f}
        existing={null}
        onClose={() => setSheet(null)}
        onSaved={(newId) => {
          setSheet(null);
          setMessage(t("cmFolderCreated"));
          reloadAll();
          openFolder(newId);
        }}
      />
      <FolderForm
        key={`rn-${sheet === "rename"}`}
        visible={sheet === "rename"}
        parent={null}
        existing={f}
        onClose={() => setSheet(null)}
        onSaved={() => {
          setSheet(null);
          setMessage(t("cmFolderSaved"));
          reloadAll();
        }}
      />
      <AccessSheet
        key={`ac-${sheet === "access"}`}
        visible={sheet === "access"}
        folder={f}
        onClose={() => setSheet(null)}
        onSaved={() => {
          setSheet(null);
          setMessage(t("cmAccessSaved"));
          reloadAll();
        }}
      />
      <ConfirmDialog
        visible={confirm}
        title={t("cmDeleteFolderTitle", { name: f.name })}
        body={t("cmDeleteFolderBody")}
        confirmLabel={t("cmDeleteFolder")}
        danger
        busy={busy}
        error={error}
        onConfirm={() => void remove()}
        onCancel={() => setConfirm(false)}
        testID="folder-delete-confirm"
      />
    </Screen>
  );
}

// --- a document --------------------------------------------------------------------------------

export function DocumentScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const key = String(id);
  const zone = useZone();
  const loaded = useLoad<DocumentDetail>(() => loadDocument(key), `document:${key}`);
  const d = loaded.data;
  const [sheet, setSheet] = useState<"version" | "rename" | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [opening, setOpening] = useState<number | null>(null);
  const [viewing, setViewing] = useState<{
    number: number;
    name: string;
    contentType: string;
    canDownload: boolean;
  } | null>(null);
  const { me } = useSession();
  const [problem, setProblem] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [file, setFile] = useState<UploadedFile | null>(null);
  const [note, setNote] = useState("");
  const [title, setTitle] = useState("");
  const [uploading, setUploading] = useState(false);
  useRefreshOnFocus(loaded.reload);
  if (!d)
    return (
      <Screen testID="document">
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

  async function open(v: {
    number: number;
    name: string;
    content_type: string;
    previewable: boolean;
    can_download: boolean;
  }) {
    const { number, name } = v;
    setProblem("");
    if (canShowHere(v)) {
      setViewing({ number, name, contentType: v.content_type, canDownload: v.can_download });
      return;
    }
    if (!v.can_download) {
      setProblem(t(v.previewable ? "viewerNoCopyOnPhone" : "viewerNoCopy"));
      return;
    }
    setOpening(number);
    const result = await call(
      documentsDownload({
        path: { document_id: key },
        query: { version: number },
        parseAs: "arrayBuffer",
      }),
    );
    if (!result.ok) {
      setOpening(null);
      setProblem(errorText(result) || t("cmOpenFailed"));
      return;
    }
    const shared = await shareDownloaded({ id: key, name }, result.data as unknown as ArrayBuffer);
    setOpening(null);
    if (shared !== "opened") setProblem(t("cmOpenFailed"));
  }
  async function addVersion() {
    if (!file) return;
    setBusy(true);
    setError("");
    const result = await ccall(
      documentsVersionsAdd({ path: { document_id: key }, body: { file_id: file.id, note } }),
    );
    setBusy(false);
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    setSheet(null);
    setFile(null);
    setNote("");
    setMessage(t("cmVersionAdded"));
    loaded.reload();
  }
  async function rename() {
    setBusy(true);
    setError("");
    const result = await ccall(
      documentsDocumentsUpdate({ path: { document_id: key }, body: { title } }),
    );
    setBusy(false);
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    setSheet(null);
    setMessage(t("cmDocumentRenamed"));
    loaded.reload();
  }
  async function remove() {
    setBusy(true);
    setError("");
    const result = await ccall(documentsDocumentsDelete({ path: { document_id: key } }));
    setBusy(false);
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    setConfirm(false);
    router.back();
  }
  return (
    <Screen
      testID="document"
      refreshing={false}
      onRefresh={loaded.reload}
      overlay={
        <Snackbar message={message} onDismiss={() => setMessage("")} testID="document-toast" />
      }
    >
      <PageHeader
        icon={FileIcon}
        title={d.title}
        subtitle={d.path.map((p) => p.name).join(" › ")}
        testID="document-header"
      >
        <Chip label={t("cmVersion", { number: d.current_number })} />
        {d.is_confidential ? <Chip label={t("cmConfidential")} icon={Lock} /> : null}
      </PageHeader>
      <SectionCard>
        <Txt variant="body">
          {d.name} · {sizeText(d.size)}
        </Txt>
        {d.uploaded_by ? (
          <Txt variant="secondary" tone="secondary">
            {t("cmUploadedByOn", {
              name: d.uploaded_by.name,
              time: momentText(d.updated_at, zone),
            })}
          </Txt>
        ) : null}
        <Button
          label={opening === d.current_number ? t("cmOpening") : t("cmOpenFile")}
          busy={opening === d.current_number}
          onPress={() =>
            void open({
              number: d.current_number,
              name: d.name,
              content_type: d.content_type,
              previewable: d.previewable,
              can_download: d.can_download,
            })
          }
          testID="document-open"
        />
        {d.is_confidential ? (
          <Txt variant="secondary" tone="secondary">
            {t("cmDownloadsRecorded")}
          </Txt>
        ) : null}
        {problem ? <ErrorText testID="document-error">{problem}</ErrorText> : null}
      </SectionCard>
      {d.can_edit || d.can_delete ? (
        <SectionCard>
          {d.can_edit ? (
            <>
              <Button
                label={t("cmNewVersion")}
                kind="outlined"
                icon={Upload}
                onPress={() => {
                  setError("");
                  setSheet("version");
                }}
                testID="document-new-version"
              />
              <Button
                label={t("cmRenameDocument")}
                kind="outlined"
                onPress={() => {
                  setError("");
                  setTitle(d.title);
                  setSheet("rename");
                }}
                testID="document-rename"
              />
            </>
          ) : null}
          {d.can_delete ? (
            <Button
              label={t("delete")}
              kind="danger"
              onPress={() => {
                setError("");
                setConfirm(true);
              }}
              testID="document-delete"
            />
          ) : null}
        </SectionCard>
      ) : null}
      <SectionCard title={t("cmVersions")} padded={false}>
        <ListGroup>
          {d.versions.map((v) => (
            <ListRow
              key={v.number}
              icon={FileIcon}
              title={`${t("cmVersion", { number: v.number })}${v.number === d.current_number ? ` (${t("cmCurrent")})` : ""}`}
              subtitle={[
                v.available ? `${v.name} · ${sizeText(v.size)}` : t("cmNotAvailable"),
                v.uploaded_by?.name,
                momentText(v.created_at, zone),
                v.note || undefined,
              ]
                .filter(Boolean)
                .join(" · ")}
              onPress={v.available ? () => void open(v) : undefined}
              chevron={false}
              testID={`version-${v.number}`}
            />
          ))}
        </ListGroup>
      </SectionCard>
      {viewing ? (
        <FileViewerModal
          file={{ id: key, name: viewing.name, content_type: viewing.contentType }}
          source={{ kind: "document", version: viewing.number }}
          watermark={
            viewing.canDownload || !me
              ? null
              : watermarkText(
                  {
                    name: me.employee?.full_name || me.user.display_name || me.user.email,
                    email: me.user.email,
                  },
                  new Date(),
                )
          }
          canDownload={viewing.canDownload}
          onClose={() => setViewing(null)}
        />
      ) : null}
      <FormSheet
        visible={sheet === "version"}
        title={t("cmNewVersion")}
        onClose={() => setSheet(null)}
        testID="version-sheet"
      >
        <FileInput
          label={t("cmAttach")}
          purpose="documents.file"
          value={file}
          onChange={setFile}
          onBusy={setUploading}
          testID="version-file"
        />
        <TextField
          label={t("cmVersionNote")}
          value={note}
          onChangeText={setNote}
          testID="version-note"
        />
        {error ? <ErrorText>{error}</ErrorText> : null}
        <Button
          label={t("cmNewVersion")}
          busy={busy}
          missing={!file ? t("missingFile") : null}
          disabled={uploading}
          onPress={() => void addVersion()}
          testID="version-send"
        />
      </FormSheet>
      <FormSheet
        visible={sheet === "rename"}
        title={t("cmRenameDocument")}
        onClose={() => setSheet(null)}
        testID="rename-sheet"
      >
        <TextField
          label={t("cmDocumentTitle")}
          value={title}
          maxLength={200}
          onChangeText={setTitle}
          testID="rename-title"
        />
        {error ? <ErrorText>{error}</ErrorText> : null}
        <Button
          label={t("save")}
          busy={busy}
          missing={!title.trim() ? t("missingTitle") : null}
          onPress={() => void rename()}
          testID="rename-save"
        />
      </FormSheet>
      <ConfirmDialog
        visible={confirm}
        title={t("cmDeleteDocumentTitle", { name: d.title })}
        body={t("cmDeleteDocumentBody")}
        confirmLabel={t("delete")}
        danger
        busy={busy}
        error={error}
        onConfirm={() => void remove()}
        onCancel={() => setConfirm(false)}
        testID="document-delete-confirm"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  pad: { padding: space.lg, gap: space.md },
});
