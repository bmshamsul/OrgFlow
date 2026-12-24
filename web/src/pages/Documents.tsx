import {
  documentsDocumentsCreate,
  documentsDocumentsDelete,
  documentsDocumentsGet,
  documentsDocumentsUpdate,
  documentsFolderDocuments,
  documentsFoldersCreate,
  documentsFoldersDelete,
  documentsFoldersGet,
  documentsFoldersList,
  documentsFoldersSetAccess,
  documentsFoldersUpdate,
  documentsSearch,
  documentsVersionsAdd,
  filesUpload,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  File as FileIcon,
  Folder,
  FolderPlus,
  Lock,
  Shield,
  Trash2,
  Upload,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";

import { ApiError, call } from "../api";
import { ChipList, PersonPicker } from "../components/CommBits";
import { Combobox } from "../components/Combobox";
import { ConfirmDialog, Modal } from "../components/Dialog";
import { FileViewer } from "../components/FileViewer";
import { downloadFrom, TextArea } from "../components/LeaveBits";
import { Menu, MenuItem } from "../components/Menu";
import { useToast } from "../components/Toast";
import {
  Button,
  Chip,
  DetailList,
  EmptyState,
  ErrorBanner,
  Loading,
  Page,
  Pager,
  SearchField,
  SectionCard,
  SelectField,
  Switch,
  TextField,
  fieldError,
} from "../components/ui";
import {
  as,
  fileSize,
  useCommOn,
  type AccessEntry,
  type DocumentDetail,
  type DocumentRow,
  type FolderDetail,
  type FolderRow,
  type Page as Paged,
} from "../commData";
import { useBranches, useDepartments, useRoles } from "../data";
import { formatDateTime } from "../format";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { NotFound } from "./Status";
import { useQueryPage } from "../queryState";

const PAGE_SIZE = 25;

function useRefreshDocuments() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ["documents"] });
}

const downloadPath = (id: string, version?: number) =>
  `/api/v1/documents/documents/${id}/download${version ? `?version=${version}` : ""}`;
const viewPath = (id: string, version?: number) =>
  `/api/v1/documents/documents/${id}/view${version ? `?version=${version}` : ""}`;

/**
 * What a person can do with one version of a document: open it in the viewer (when its type can be
 * shown) and download it (when their level allows a copy). "Open only" never downloads, and its
 * viewer carries the watermark.
 */
function DocFileActions({
  id,
  title,
  name,
  contentType,
  previewable,
  canDownload,
  version,
  primary = false,
  label,
}: {
  id: string;
  title: string;
  name: string;
  contentType: string;
  previewable: boolean;
  canDownload: boolean;
  version?: number;
  primary?: boolean;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const shown = label ?? title;
  const paths = { view: viewPath(id, version), download: downloadPath(id, version) };
  return (
    <>
      {previewable ? (
        <Button kind={primary ? "primary" : "secondary"} icon={Eye} onClick={() => setOpen(true)}>
          {t("cmOpen")}
          <span className="sr-only"> {shown}</span>
        </Button>
      ) : null}
      {canDownload ? (
        <Button
          icon={Download}
          onClick={() => {
            setFailed(false);
            downloadFrom(paths.download, name || title).catch(() => setFailed(true));
          }}
        >
          {t("cmDownload")}
          <span className="sr-only"> {shown}</span>
        </Button>
      ) : null}
      {!previewable && !canDownload ? <span className="muted">{t("fileNoCopy")}</span> : null}
      {failed ? (
        <p role="alert" className="field-error">
          {t("downloadFailed")}
        </p>
      ) : null}
      {open ? (
        <FileViewer
          file={{ id, name: name || title, content_type: contentType }}
          paths={paths}
          watermark={!canDownload}
          canDownload={canDownload}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

function useFolders(parent: string | null, enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["documents", "folders", parent ?? "top"],
    queryFn: () =>
      call(documentsFoldersList({ query: parent ? { parent } : {} })).then((r) =>
        as<FolderRow[]>(r),
      ),
  });
}

function useFolder(id: string | undefined) {
  return useQuery({
    enabled: Boolean(id),
    queryKey: ["documents", "folder", id],
    queryFn: () =>
      call(documentsFoldersGet({ path: { folder_id: id ?? "" } })).then((r) => as<FolderDetail>(r)),
  });
}

// --- the tree --------------------------------------------------------------------------------------

function TreeNode({
  folder,
  currentId,
  ancestors,
}: {
  folder: FolderRow;
  currentId: string | undefined;
  ancestors: Set<string>;
}) {
  const [manual, setManual] = useState<boolean | null>(null);
  const open = manual ?? ancestors.has(folder.id);
  const children = useFolders(folder.id, open);
  return (
    <li>
      <div className="doc-node">
        <button
          type="button"
          className="icon-button icon-button-small"
          aria-expanded={open}
          aria-label={t(open ? "cmCollapseFolder" : "cmExpandFolder", { name: folder.name })}
          onClick={() => setManual(!open)}
        >
          {open ? (
            <ChevronDown size={16} aria-hidden="true" />
          ) : (
            <ChevronRight size={16} aria-hidden="true" />
          )}
        </button>
        <Link
          to={`/documents/folders/${folder.id}`}
          className={`doc-node-link${folder.id === currentId ? " doc-node-current" : ""}`}
          aria-current={folder.id === currentId ? "page" : undefined}
        >
          {folder.is_confidential ? (
            <Lock size={14} aria-hidden="true" />
          ) : (
            <Folder size={14} aria-hidden="true" />
          )}
          <span>{folder.name}</span>
        </Link>
      </div>
      {open ? (
        children.isPending ? (
          <p className="muted doc-node-note">{t("loading")}</p>
        ) : (
          <ul className="doc-tree doc-tree-nested">
            {(children.data ?? []).map((child) => (
              <TreeNode key={child.id} folder={child} currentId={currentId} ancestors={ancestors} />
            ))}
            {(children.data ?? []).length === 0 ? (
              <li className="muted doc-node-note">{t("cmNoSubfolders")}</li>
            ) : null}
          </ul>
        )
      ) : null}
    </li>
  );
}

function Tree({ currentId, ancestors }: { currentId: string | undefined; ancestors: Set<string> }) {
  const top = useFolders(null);
  return (
    <nav className="doc-tree-wrap" aria-label={t("cmFolders")}>
      {top.isPending ? (
        <Loading />
      ) : (
        <ul className="doc-tree">
          {(top.data ?? []).map((f) => (
            <TreeNode key={f.id} folder={f} currentId={currentId} ancestors={ancestors} />
          ))}
        </ul>
      )}
    </nav>
  );
}

// --- uploading -------------------------------------------------------------------------------------

async function uploadFile(file: File): Promise<{ id: string; name: string }> {
  return call(
    filesUpload({ body: { file: file as unknown as string, purpose: "documents.file" } }),
  );
}

function UploadDialog({
  open,
  folderId,
  onClose,
}: {
  open: boolean;
  folderId: string;
  onClose: () => void;
}) {
  const refresh = useRefreshDocuments();
  const toast = useToast();
  const navigate = useNavigate();
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const send = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error("no file");
      const stored = await uploadFile(file);
      return call(
        documentsDocumentsCreate({
          path: { folder_id: folderId },
          body: { title: title.trim() || undefined, file_id: stored.id, note },
        }),
      ).then((r) => as<DocumentDetail>(r));
    },
    onSuccess: async (made) => {
      await refresh();
      toast(t("cmUploadedToast"));
      onClose();
      navigate(`/documents/documents/${made.id}`);
    },
  });
  return (
    <Modal open={open} title={t("cmUploadDocument")} onClose={onClose}>
      <div className="field">
        <label htmlFor="doc-file">{t("cmFile")}</label>
        <input
          id="doc-file"
          type="file"
          onChange={(event) => {
            const chosen = event.target.files?.[0] ?? null;
            setFile(chosen);
            if (chosen && !title) setTitle(chosen.name.replace(/\.[^.]+$/, ""));
          }}
        />
        {fieldError(send.error, "file_id") ? (
          <small className="field-error">{fieldError(send.error, "file_id")}</small>
        ) : null}
      </div>
      <TextField
        label={t("cmDocumentTitle")}
        value={title}
        maxLength={200}
        onChange={(event) => setTitle(event.target.value)}
        error={fieldError(send.error, "title")}
      />
      <TextArea
        label={t("cmVersionNote")}
        value={note}
        rows={2}
        onChange={(event) => setNote(event.target.value)}
      />
      <ErrorBanner error={send.error instanceof ApiError ? send.error : null} />
      <div className="dialog-actions">
        <Button onClick={onClose}>{t("cancel")}</Button>
        <Button
          kind="primary"
          icon={Upload}
          busy={send.isPending}
          disabled={!file}
          onClick={() => send.mutate()}
        >
          {t("cmUpload")}
        </Button>
      </div>
    </Modal>
  );
}

// --- folders: create, rename, access ----------------------------------------------------------------

function FolderForm({
  open,
  parent,
  existing,
  onClose,
}: {
  open: boolean;
  parent: FolderDetail | null;
  existing: FolderDetail | null;
  onClose: () => void;
}) {
  const refresh = useRefreshDocuments();
  const toast = useToast();
  const navigate = useNavigate();
  const departments = useDepartments();
  const [name, setName] = useState(existing?.name ?? "");
  const [department, setDepartment] = useState(existing?.department_id ?? "");
  const [confidential, setConfidential] = useState(existing?.is_confidential ?? false);
  const save = useMutation({
    mutationFn: () =>
      existing
        ? call(
            documentsFoldersUpdate({
              path: { folder_id: existing.id },
              body: { name, is_confidential: confidential },
            }),
          )
        : call(
            documentsFoldersCreate({
              body: {
                name,
                parent_id: parent?.id ?? null,
                department_id: parent ? undefined : department || null,
                is_confidential: confidential,
              },
            }),
          ),
    onSuccess: async (saved) => {
      await refresh();
      toast(existing ? t("cmFolderSaved") : t("cmFolderCreated"));
      onClose();
      if (!existing) navigate(`/documents/folders/${as<FolderDetail>(saved).id}`);
    },
  });
  return (
    <Modal open={open} title={existing ? t("cmRenameFolder") : t("cmNewFolder")} onClose={onClose}>
      <TextField
        label={t("cmFolderName")}
        value={name}
        maxLength={120}
        onChange={(event) => setName(event.target.value)}
        error={fieldError(save.error, "name")}
      />
      {!parent && !existing ? (
        <Combobox
          label={t("cmFolderDepartment")}
          hint={t("cmFolderDepartmentHint")}
          options={(departments.data ?? []).map((d) => ({ value: d.id, label: d.name }))}
          value={department}
          onChange={setDepartment}
          clearable
          placeholder={t("cmNoDepartment")}
          error={fieldError(save.error, "department_id")}
        />
      ) : null}
      <Switch
        label={t("cmConfidential")}
        checked={confidential}
        onChange={(event) => setConfidential(event.target.checked)}
      />
      <p className="muted">{t("cmConfidentialHint")}</p>
      <ErrorBanner error={save.error} />
      <div className="dialog-actions">
        <Button onClick={onClose}>{t("cancel")}</Button>
        <Button
          kind="primary"
          busy={save.isPending}
          disabled={!name.trim()}
          onClick={() => save.mutate()}
        >
          {t("save")}
        </Button>
      </div>
    </Modal>
  );
}

type Draft = {
  kind: AccessEntry["kind"];
  id: string | null;
  name: string;
  level: AccessEntry["level"];
};

function AccessDialog({
  open,
  folder,
  onClose,
}: {
  open: boolean;
  folder: FolderDetail;
  onClose: () => void;
}) {
  const { me } = useSession();
  const refresh = useRefreshDocuments();
  const toast = useToast();
  const departments = useDepartments();
  const branches = useBranches();
  const rolesAllowed = can(me, "accounts.role.view");
  const roles = useRoles(rolesAllowed);
  const [mode, setMode] = useState<"inherit" | "own">(folder.access_mode);
  const removed = useRef<Draft | null>(null);
  const [entries, setEntries] = useState<Draft[]>(
    (folder.entries ?? []).map((e) => ({ kind: e.kind, id: e.id, name: e.name, level: e.level })),
  );
  const [kind, setKind] = useState<Draft["kind"]>("department");
  const [level, setLevel] = useState<Draft["level"]>("view");
  const sub = Boolean(folder.parent_id);
  const own = mode === "own" || !sub;
  const save = useMutation({
    mutationFn: () =>
      call(
        documentsFoldersSetAccess({
          path: { folder_id: folder.id },
          body: {
            mode: sub ? mode : "own",
            entries: own
              ? entries.map((e) => ({ kind: e.kind, id: e.id ?? undefined, level: e.level }))
              : [],
          },
        }),
      ),
    onSuccess: async () => {
      await refresh();
      toast(t("cmAccessSaved"));
      onClose();
    },
  });
  function add(entry: Draft) {
    // The same person, department, branch or access level is listed once, at the last level chosen.
    setEntries((all) => [
      ...all.filter((e) => !(e.kind === entry.kind && e.id === entry.id)),
      entry,
    ]);
  }
  const kinds: { value: Draft["kind"]; label: string }[] = [
    { value: "department", label: t("cmKindDepartment") },
    { value: "branch", label: t("cmKindBranch") },
    ...(rolesAllowed ? [{ value: "role" as const, label: t("cmKindRole") }] : []),
    ...(can(me, "people.employee.view")
      ? [{ value: "user" as const, label: t("cmKindPerson") }]
      : []),
    { value: "everyone", label: t("cmKindEveryone") },
  ];
  const label = (e: Draft) => `${e.name || t("cmKindEveryone")} · ${t(`cmLevel.${e.level}`)}`;
  return (
    <Modal open={open} title={t("cmFolderAccess", { name: folder.name })} onClose={onClose} wide>
      {sub ? (
        <SelectField
          label={t("cmAccessMode")}
          value={mode}
          onChange={(event) => setMode(event.target.value as "inherit" | "own")}
          options={[
            {
              value: "inherit",
              label: t("cmInheritFrom", {
                name: folder.inherited_from?.name ?? t("cmFolderAbove"),
              }),
            },
            { value: "own", label: t("cmOwnAccess") },
          ]}
        />
      ) : null}
      {own ? (
        <>
          {folder.department_default ? <p className="muted">{t("cmDepartmentDefault")}</p> : null}
          <ChipList
            label={t("cmAccessEntries")}
            items={entries.map((e, i) => ({ id: String(i), name: label(e) }))}
            onRemove={(i) => {
              removed.current = entries[Number(i)] ?? null;
              setEntries((all) => all.filter((_, at) => String(at) !== i));
            }}
            onRestore={() => {
              const back = removed.current;
              if (back) setEntries((all) => [...all, back]);
            }}
          />
          <div className="cm-access-add">
            <SelectField
              label={t("cmGiveAccessTo")}
              value={kind}
              onChange={(event) => setKind(event.target.value as Draft["kind"])}
              options={kinds}
            />
            <SelectField
              label={t("cmAccessLevel")}
              value={level}
              onChange={(event) => setLevel(event.target.value as Draft["level"])}
              options={(kind === "everyone"
                ? (["view_only", "view", "edit"] as const)
                : (["view_only", "view", "edit", "manage"] as const)
              ).map((l) => ({ value: l, label: t(`cmLevel.${l}`) }))}
            />
          </div>
          {kind === "department" ? (
            <Combobox
              label={t("cmChooseDepartment")}
              options={(departments.data ?? []).map((d) => ({ value: d.id, label: d.name }))}
              value=""
              onChange={(id) => {
                const d = departments.data?.find((x) => x.id === id);
                if (d) add({ kind, id: d.id, name: d.name, level });
              }}
              placeholder={t("choose")}
            />
          ) : kind === "branch" ? (
            <Combobox
              label={t("cmChooseBranch")}
              options={(branches.data ?? []).map((b) => ({ value: b.id, label: b.name }))}
              value=""
              onChange={(id) => {
                const b = branches.data?.find((x) => x.id === id);
                if (b) add({ kind, id: b.id, name: b.name, level });
              }}
              placeholder={t("choose")}
            />
          ) : kind === "role" ? (
            <Combobox
              label={t("cmChooseAccessLevel")}
              options={(roles.data ?? []).map((r) => ({ value: r.id, label: r.name }))}
              value=""
              onChange={(id) => {
                const r = roles.data?.find((x) => x.id === id);
                if (r) add({ kind, id: r.id, name: r.name, level });
              }}
              placeholder={t("choose")}
            />
          ) : kind === "user" ? (
            <PersonPicker
              label={t("cmChoosePerson")}
              source="employees"
              onPick={(p) => add({ kind, id: p.id, name: p.name, level })}
            />
          ) : (
            <Button onClick={() => add({ kind: "everyone", id: null, name: "Everyone", level })}>
              {t("cmAddEveryone")}
            </Button>
          )}
        </>
      ) : null}
      <ErrorBanner error={save.error} />
      <div className="dialog-actions">
        <Button onClick={onClose}>{t("cancel")}</Button>
        <Button kind="primary" busy={save.isPending} onClick={() => save.mutate()}>
          {t("save")}
        </Button>
      </div>
    </Modal>
  );
}

// --- the folder page -------------------------------------------------------------------------------

function DocumentTable({ rows }: { rows: DocumentRow[] }) {
  return (
    <>
      <div className="table-wrap" role="region" aria-label={t("cmDocumentsTable")} tabIndex={0}>
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">{t("cmDocumentTitle")}</th>
              <th scope="col">{t("cmVersion")}</th>
              <th scope="col">{t("cmSize")}</th>
              <th scope="col">{t("cmUpdated")}</th>
              <th scope="col">
                <span className="sr-only">{t("actions")}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((d) => (
              <tr key={d.id}>
                <th scope="row">
                  <Link to={`/documents/documents/${d.id}`} className="doc-title">
                    <FileIcon size={16} aria-hidden="true" />
                    {d.title}
                  </Link>
                  {d.folder ? <span className="muted doc-where"> {d.folder}</span> : null}
                </th>
                <td>v{d.current_number}</td>
                <td>{fileSize(d.size)}</td>
                <td>
                  {formatDateTime(d.updated_at)}
                  {d.uploaded_by ? <span className="muted"> · {d.uploaded_by.name}</span> : null}
                </td>
                <td>
                  <div className="doc-actions">
                    <DocFileActions
                      id={d.id}
                      title={d.title}
                      name={d.name}
                      contentType={d.content_type}
                      previewable={d.previewable}
                      canDownload={d.can_download}
                    />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function FolderContent({ folder }: { folder: FolderDetail }) {
  const navigate = useNavigate();
  const toast = useToast();
  const refresh = useRefreshDocuments();
  const [page, setPage] = useQueryPage("docs.");
  const [dialog, setDialog] = useState<"upload" | "folder" | "rename" | "access" | "delete" | null>(
    null,
  );
  const subfolders = useFolders(folder.id);
  const documents = useQuery({
    // The administration right shows the folder and its access, never its documents (404).
    enabled: folder.can_read,
    queryKey: ["documents", "folder", folder.id, "documents", page],
    queryFn: () =>
      call(
        documentsFolderDocuments({
          path: { folder_id: folder.id },
          query: { page, page_size: PAGE_SIZE },
        }),
      ).then((r) => as<Paged<DocumentRow>>(r)),
  });
  const remove = useMutation({
    mutationFn: () => call(documentsFoldersDelete({ path: { folder_id: folder.id } })),
    onSuccess: async () => {
      await refresh();
      toast(t("cmFolderDeleted"));
      navigate(folder.parent_id ? `/documents/folders/${folder.parent_id}` : "/documents");
    },
  });
  const rows = documents.data?.results ?? [];
  const governing =
    folder.access_mode === "own"
      ? t("cmOwnAccess")
      : t("cmInheritFrom", { name: folder.inherited_from?.name ?? t("cmFolderAbove") });
  return (
    <Page
      title={folder.name}
      back={
        folder.parent_id
          ? {
              to: `/documents/folders/${folder.parent_id}`,
              label: folder.path[folder.path.length - 1]?.name ?? t("cmDocuments"),
            }
          : { to: "/documents", label: t("cmDocuments") }
      }
      actions={
        <>
          {folder.can_upload ? (
            <Button kind="primary" icon={Upload} onClick={() => setDialog("upload")}>
              {t("cmUploadDocument")}
            </Button>
          ) : null}
          {folder.can_create_folder ? (
            <Button icon={FolderPlus} onClick={() => setDialog("folder")}>
              {t("cmNewSubfolder")}
            </Button>
          ) : null}
          {folder.can_set_access || folder.can_delete ? (
            <Menu
              label={t("moreActions")}
              trigger={<ChevronDown size={16} aria-hidden="true" />}
              triggerClassName="icon-button"
            >
              {folder.can_set_access ? (
                <MenuItem icon={Shield} onSelect={() => setDialog("access")}>
                  {t("cmManageAccess")}
                </MenuItem>
              ) : null}
              {folder.can_set_access ? (
                <MenuItem onSelect={() => setDialog("rename")}>{t("cmRenameFolder")}</MenuItem>
              ) : null}
              {folder.can_delete ? (
                <MenuItem icon={Trash2} danger onSelect={() => setDialog("delete")}>
                  {t("cmDeleteFolder")}
                </MenuItem>
              ) : null}
            </Menu>
          ) : null}
        </>
      }
    >
      <div className="doc-facts">
        {folder.is_confidential ? (
          <Chip icon={Lock} tone="warning">
            {t("cmConfidential")}
          </Chip>
        ) : null}
        {folder.can_set_access ? <Chip icon={Shield}>{governing}</Chip> : null}
        <Chip>{t(`cmLevelMine.${folder.my_level || "none"}` as never)}</Chip>
      </div>
      <ErrorBanner error={remove.error ?? documents.error} />
      {(subfolders.data ?? []).length > 0 ? (
        <SectionCard title={t("cmSubfolders")}>
          <ul className="doc-folders" aria-label={t("cmSubfolders")}>
            {(subfolders.data ?? []).map((f) => (
              <li key={f.id}>
                <Link to={`/documents/folders/${f.id}`} className="doc-folder">
                  {f.is_confidential ? (
                    <Lock size={18} aria-hidden="true" />
                  ) : (
                    <Folder size={18} aria-hidden="true" />
                  )}
                  <span>{f.name}</span>
                  <span className="muted">{t("cmDocumentCount", { count: f.document_count })}</span>
                </Link>
              </li>
            ))}
          </ul>
        </SectionCard>
      ) : null}
      <SectionCard title={t("cmDocuments")} flush>
        {!folder.can_read ? (
          <EmptyState icon={FileIcon} title={t("cmNoReadAccess")} body={t("cmNoReadAccessBody")} />
        ) : documents.isPending ? (
          <Loading />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={FileIcon}
            title={t("cmNoDocuments")}
            body={folder.can_upload ? t("cmNoDocumentsUpload") : undefined}
            action={
              folder.can_upload ? (
                <Button kind="primary" icon={Upload} onClick={() => setDialog("upload")}>
                  {t("cmUploadDocument")}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <DocumentTable rows={rows} />
        )}
        {documents.data && documents.data.count > PAGE_SIZE ? (
          <Pager page={page} pageSize={PAGE_SIZE} count={documents.data.count} onPage={setPage} />
        ) : null}
      </SectionCard>
      <UploadDialog
        key={`u${dialog === "upload"}`}
        open={dialog === "upload"}
        folderId={folder.id}
        onClose={() => setDialog(null)}
      />
      <FolderForm
        key={`f${dialog === "folder"}`}
        open={dialog === "folder"}
        parent={folder}
        existing={null}
        onClose={() => setDialog(null)}
      />
      <FolderForm
        key={`r${dialog === "rename"}`}
        open={dialog === "rename"}
        parent={null}
        existing={folder}
        onClose={() => setDialog(null)}
      />
      <AccessDialog
        key={`a${dialog === "access"}`}
        open={dialog === "access"}
        folder={folder}
        onClose={() => setDialog(null)}
      />
      <ConfirmDialog
        open={dialog === "delete"}
        title={t("cmDeleteFolderTitle", { name: folder.name })}
        body={t("cmDeleteFolderBody")}
        confirmLabel={t("cmDeleteFolder")}
        danger
        busy={remove.isPending}
        error={remove.error ? <ErrorBanner error={remove.error} /> : undefined}
        onConfirm={() => remove.mutate()}
        onCancel={() => setDialog(null)}
      />
    </Page>
  );
}

function SearchResults({ q }: { q: string }) {
  const [page, setPage] = useState(1);
  const found = useQuery({
    queryKey: ["documents", "search", q, page],
    queryFn: () =>
      call(documentsSearch({ query: { q, page, page_size: PAGE_SIZE } })).then((r) =>
        as<Paged<DocumentRow>>(r),
      ),
  });
  if (found.isPending) return <Loading />;
  const rows = found.data?.results ?? [];
  return (
    <SectionCard title={t("cmSearchResults")} flush>
      {rows.length === 0 ? (
        <EmptyState icon={FileIcon} title={t("cmNoDocumentsFound")} />
      ) : (
        <DocumentTable rows={rows} />
      )}
      {found.data && found.data.count > PAGE_SIZE ? (
        <Pager page={page} pageSize={PAGE_SIZE} count={found.data.count} onPage={setPage} />
      ) : null}
    </SectionCard>
  );
}

export function DocumentsPage() {
  const { id } = useParams();
  const on = useCommOn().documents;
  const { me } = useSession();
  const [params, setParams] = useSearchParams();
  const [text, setText] = useState(params.get("q") ?? "");
  const [dialog, setDialog] = useState(false);
  const q = (params.get("q") ?? "").trim();
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          if (text.trim()) next.set("q", text.trim());
          else next.delete("q");
          return next;
        },
        { replace: true },
      );
    }, 300);
    return () => window.clearTimeout(timer);
  }, [text, setParams]);
  const folder = useFolder(id);
  const top = useFolders(null, on);
  if (!on) return <NotFound />;
  if (id && folder.error instanceof ApiError && folder.error.status === 404) return <NotFound />;
  const ancestors = new Set(folder.data?.path.map((p) => p.id) ?? []);
  const search = q.length >= 2;
  const mayCreate = can(me, "documents.folder.create");
  return (
    <div className="doc-layout">
      <aside className="doc-side" aria-label={t("cmFolders")}>
        <SearchField
          label={t("cmSearchDocuments")}
          placeholder={t("cmSearchDocuments")}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <Tree currentId={id} ancestors={ancestors} />
      </aside>
      <div className="doc-main">
        {search ? (
          <Page title={t("cmDocuments")} description={t("cmSearchingFor", { q })}>
            <SearchResults q={q} />
          </Page>
        ) : id ? (
          folder.data ? (
            <FolderContent key={folder.data.id} folder={folder.data} />
          ) : (
            <Loading />
          )
        ) : (
          <Page
            title={t("cmDocuments")}
            description={t("cmDocumentsDescription")}
            actions={
              mayCreate ? (
                <Button kind="primary" icon={FolderPlus} onClick={() => setDialog(true)}>
                  {t("cmNewFolder")}
                </Button>
              ) : undefined
            }
          >
            <SectionCard title={t("cmFolders")}>
              {top.isPending ? (
                <Loading />
              ) : (top.data ?? []).length === 0 ? (
                <EmptyState
                  icon={Folder}
                  title={t("cmNoFolders")}
                  body={t("cmNoFoldersBody")}
                  action={
                    mayCreate ? (
                      <Button kind="primary" icon={FolderPlus} onClick={() => setDialog(true)}>
                        {t("cmNewFolder")}
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                <ul className="doc-folders" aria-label={t("cmFolders")}>
                  {(top.data ?? []).map((f) => (
                    <li key={f.id}>
                      <Link to={`/documents/folders/${f.id}`} className="doc-folder">
                        {f.is_confidential ? (
                          <Lock size={18} aria-hidden="true" />
                        ) : (
                          <Folder size={18} aria-hidden="true" />
                        )}
                        <span>{f.name}</span>
                        <span className="muted">
                          {t("cmDocumentCount", { count: f.document_count })}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </SectionCard>
            <FolderForm
              key={`n${dialog}`}
              open={dialog}
              parent={null}
              existing={null}
              onClose={() => setDialog(false)}
            />
          </Page>
        )}
      </div>
    </div>
  );
}

// --- one document ----------------------------------------------------------------------------------

export function DocumentPage() {
  const { id = "" } = useParams();
  const on = useCommOn().documents;
  const navigate = useNavigate();
  const toast = useToast();
  const refresh = useRefreshDocuments();
  const [dialog, setDialog] = useState<"version" | "rename" | "delete" | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState("");
  const [title, setTitle] = useState("");
  const doc = useQuery({
    enabled: on,
    queryKey: ["documents", "document", id],
    queryFn: () =>
      call(documentsDocumentsGet({ path: { document_id: id } })).then((r) => as<DocumentDetail>(r)),
  });
  const addVersion = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error("no file");
      const stored = await uploadFile(file);
      return call(
        documentsVersionsAdd({ path: { document_id: id }, body: { file_id: stored.id, note } }),
      );
    },
    onSuccess: async () => {
      await refresh();
      toast(t("cmVersionAdded"));
      setDialog(null);
      setFile(null);
      setNote("");
    },
  });
  const rename = useMutation({
    mutationFn: () =>
      call(documentsDocumentsUpdate({ path: { document_id: id }, body: { title } })),
    onSuccess: async () => {
      await refresh();
      toast(t("cmDocumentRenamed"));
      setDialog(null);
    },
  });
  const remove = useMutation({
    mutationFn: () => call(documentsDocumentsDelete({ path: { document_id: id } })),
    onSuccess: async () => {
      await refresh();
      toast(t("cmDocumentDeleted"));
      const d = doc.data;
      navigate(d ? `/documents/folders/${d.folder_id}` : "/documents");
    },
  });
  if (!on) return <NotFound />;
  if (doc.isPending) return <Loading />;
  if (doc.error instanceof ApiError && doc.error.status === 404) return <NotFound />;
  const d = doc.data;
  if (!d) return <ErrorBanner error={doc.error} />;
  return (
    <Page
      title={d.title}
      back={{ to: `/documents/folders/${d.folder_id}`, label: d.folder ?? t("cmDocuments") }}
      actions={
        <>
          <DocFileActions
            id={d.id}
            title={d.title}
            name={d.name}
            contentType={d.content_type}
            previewable={d.previewable}
            canDownload={d.can_download}
            primary
          />
          {d.can_edit ? (
            <Button icon={Upload} onClick={() => setDialog("version")}>
              {t("cmNewVersion")}
            </Button>
          ) : null}
          {d.can_edit ? (
            <Button
              onClick={() => {
                setTitle(d.title);
                setDialog("rename");
              }}
            >
              {t("cmRename")}
            </Button>
          ) : null}
          {d.can_delete ? (
            <Button kind="danger" icon={Trash2} onClick={() => setDialog("delete")}>
              {t("delete")}
            </Button>
          ) : null}
        </>
      }
    >
      {d.is_confidential ? (
        <div className="doc-facts">
          <Chip icon={Lock} tone="warning">
            {t("cmConfidential")}
          </Chip>
          <span className="muted">{t("cmDownloadsRecorded")}</span>
        </div>
      ) : null}
      <SectionCard title={t("cmDetails")}>
        <DetailList
          rows={[
            { label: t("cmFile"), value: d.name },
            { label: t("cmVersion"), value: `v${d.current_number}` },
            { label: t("cmSize"), value: fileSize(d.size) },
            { label: t("cmFolder"), value: d.path.map((p) => p.name).join(" / ") },
            { label: t("cmUploadedBy"), value: d.uploaded_by?.name },
            { label: t("cmUpdated"), value: formatDateTime(d.updated_at) },
          ]}
        />
      </SectionCard>
      <SectionCard title={t("cmVersions")} flush>
        <div className="table-wrap" role="region" aria-label={t("cmVersionsTable")} tabIndex={0}>
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">{t("cmVersion")}</th>
                <th scope="col">{t("cmFile")}</th>
                <th scope="col">{t("cmSize")}</th>
                <th scope="col">{t("cmUploadedBy")}</th>
                <th scope="col">{t("cmNote")}</th>
                <th scope="col">
                  <span className="sr-only">{t("actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {d.versions.map((v) => (
                <tr key={v.number}>
                  <th scope="row">
                    v{v.number}
                    {v.number === d.current_number ? (
                      <span className="muted"> {t("cmCurrent")}</span>
                    ) : null}
                  </th>
                  <td>{v.name}</td>
                  <td>{fileSize(v.size)}</td>
                  <td>
                    {v.uploaded_by?.name}
                    <span className="muted"> · {formatDateTime(v.created_at)}</span>
                  </td>
                  <td>{v.note}</td>
                  <td>
                    {v.available ? (
                      <div className="doc-actions">
                        <DocFileActions
                          id={d.id}
                          title={d.title}
                          name={v.name}
                          contentType={v.content_type}
                          previewable={v.previewable}
                          canDownload={v.can_download}
                          version={v.number}
                          label={`v${v.number}`}
                        />
                      </div>
                    ) : (
                      <span className="muted">{t("cmNotAvailable")}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SectionCard>
      <Modal open={dialog === "version"} title={t("cmNewVersion")} onClose={() => setDialog(null)}>
        <div className="field">
          <label htmlFor="doc-version-file">{t("cmFile")}</label>
          <input
            id="doc-version-file"
            type="file"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
          />
        </div>
        <TextArea
          label={t("cmVersionNote")}
          value={note}
          rows={2}
          onChange={(event) => setNote(event.target.value)}
        />
        <ErrorBanner error={addVersion.error} />
        <div className="dialog-actions">
          <Button onClick={() => setDialog(null)}>{t("cancel")}</Button>
          <Button
            kind="primary"
            icon={Upload}
            busy={addVersion.isPending}
            disabled={!file}
            onClick={() => addVersion.mutate()}
          >
            {t("cmUpload")}
          </Button>
        </div>
      </Modal>
      <Modal open={dialog === "rename"} title={t("cmRename")} onClose={() => setDialog(null)}>
        <TextField
          label={t("cmDocumentTitle")}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          error={fieldError(rename.error, "title")}
        />
        <ErrorBanner error={rename.error} />
        <div className="dialog-actions">
          <Button onClick={() => setDialog(null)}>{t("cancel")}</Button>
          <Button
            kind="primary"
            busy={rename.isPending}
            disabled={!title.trim()}
            onClick={() => rename.mutate()}
          >
            {t("save")}
          </Button>
        </div>
      </Modal>
      <ConfirmDialog
        open={dialog === "delete"}
        title={t("cmDeleteDocumentTitle", { name: d.title })}
        body={t("cmDeleteDocumentBody")}
        confirmLabel={t("delete")}
        danger
        busy={remove.isPending}
        onConfirm={() => remove.mutate()}
        onCancel={() => setDialog(null)}
      />
    </Page>
  );
}
