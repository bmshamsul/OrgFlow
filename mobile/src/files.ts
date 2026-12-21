/** Attachments on the phone: choose a file, upload it through the files API, and download one to
 * the cache directory to open it with the system share/open sheet.
 *
 * Both transfers go through the generated API client, so the session token, the app-version headers
 * and the single-flight token refresh apply exactly as for every other call. */
import { filesDownload } from "@orgflow/api-client";
import * as DocumentPicker from "expo-document-picker";
import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";

import { call, type FieldError, type Outcome } from "./admin/api";
import type { SessionManager } from "./session";
import { t } from "./strings";

/** The upload limit the server reports in ``/me`` (``files_max_bytes``; the installation sets it).
 * ``0`` means unknown: nothing is checked on the phone and the server decides. */
export function uploadLimit(me: { files_max_bytes?: number } | null | undefined): number {
  const limit = me?.files_max_bytes;
  return typeof limit === "number" && limit > 0 ? limit : 0;
}

/** A limit for a hint: whole megabytes where it is one ("100 MB"). */
export function limitText(bytes: number): string {
  const megabytes = bytes / (1024 * 1024);
  return `${Number.isInteger(megabytes) ? megabytes : megabytes.toFixed(1)} MB`;
}

/** Folders of the cache directory that hold copies of people's files: downloaded attachments and
 * the chooser's copies (``expo-document-picker`` copies to ``DocumentPicker``). */
const CACHE_FOLDERS = ["attachments", "DocumentPicker"];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

/** Deletes a file or folder that may not exist; never throws. */
function discard(item: { exists?: boolean; delete: () => void }): void {
  try {
    if (item.exists !== false) item.delete();
  } catch {
    // Already gone, or the system refused: nothing more to do.
  }
}

/** Removes every cached copy of a person's files (sign-out, and at app start for leftovers). */
export async function purgeFileCache(): Promise<void> {
  for (const name of CACHE_FOLDERS) {
    try {
      discard(new Directory(Paths.cache, name));
    } catch {
      // The cache directory is not available; there is nothing to clean.
    }
  }
}

/** What the server accepts for attachments: PDF, images, Word, Excel, text, video and audio. */
export const ATTACHMENT_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "text/plain",
  "video/mp4",
  "video/webm",
  "audio/mpeg",
  "audio/mp4",
  "audio/ogg",
  "audio/wav",
  "audio/x-wav",
];

const MIME_BY_EXTENSION: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  mp4: "video/mp4",
  webm: "video/webm",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  wav: "audio/wav",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  txt: "text/plain",
};

export type PickedFile = { name: string; uri: string; size: number | null; mimeType: string };
export type UploadedFile = { id: string; name: string; size: number };

/** What a list says about a file it shows: whether the server can show it and may hand out a copy. */
export type FileInfo = {
  id: string;
  name: string;
  size: number;
  content_type?: string;
  previewable?: boolean;
  can_download?: boolean;
};

/** What the in-app viewer can show: images, PDF (react-native-pdf), video and audio (expo-video, expo-audio). */
export type ViewKind = "image" | "pdf" | "video" | "audio";

const VIEW_KINDS: [RegExp, ViewKind][] = [
  [/^image\/(png|jpeg|gif|webp)$/i, "image"],
  [/^application\/pdf$/i, "pdf"],
  [/^video\/(mp4|webm)$/i, "video"],
  [/^audio\/(mpeg|mp4|ogg|wav|x-wav|wave)$/i, "audio"],
];

export function viewKind(contentType: string | null | undefined): ViewKind | null {
  const type = (contentType ?? "").split(";")[0].trim();
  return VIEW_KINDS.find(([pattern]) => pattern.test(type))?.[1] ?? null;
}

/** The server marks the type as one it can show and the phone has a viewer for it. */
export function canShowHere(file: Pick<FileInfo, "content_type" | "previewable">): boolean {
  return file.previewable === true && viewKind(file.content_type) !== null;
}

export function mimeOf(name: string, declared?: string | null): string {
  if (declared && declared !== "application/octet-stream") return declared;
  const extension = name.split(".").pop()?.toLowerCase() ?? "";
  return MIME_BY_EXTENSION[extension] ?? "application/octet-stream";
}

/** The system file chooser. Resolves to ``null`` when the person backs out. */
export async function pickAttachment(): Promise<PickedFile | null> {
  const result = await DocumentPicker.getDocumentAsync({
    type: ATTACHMENT_TYPES,
    copyToCacheDirectory: true,
    multiple: false,
  });
  const asset = result.canceled ? null : (result.assets[0] ?? null);
  if (!asset) return null;
  return {
    name: asset.name,
    uri: asset.uri,
    size: asset.size ?? null,
    mimeType: mimeOf(asset.name, asset.mimeType),
  };
}

/** Multipart upload (``file`` and ``purpose``), as the web does. A React Native form part is
 * ``{ uri, name, type }``; the native layer streams the file. It goes through the session's own
 * sender because React Native's ``Request`` cannot carry such parts. */
export async function uploadAttachment(
  session: SessionManager,
  picked: PickedFile,
  purpose: string,
): Promise<Outcome<UploadedFile>> {
  try {
    return await sendAttachment(session, picked, purpose);
  } finally {
    // The chooser's copy has served its purpose, whether or not the upload worked.
    try {
      // Only our own cache copy is removed, never a file the person owns elsewhere.
      if (picked.uri.startsWith(Paths.cache.uri)) discard(new File(picked.uri));
    } catch {
      // Not a file in our cache: leave it.
    }
  }
}

async function sendAttachment(
  session: SessionManager,
  picked: PickedFile,
  purpose: string,
): Promise<Outcome<UploadedFile>> {
  const limit = uploadLimit(session.getState().me);
  if (limit > 0 && picked.size !== null && picked.size > limit)
    return {
      ok: false,
      status: 413,
      code: "PAYLOAD_TOO_LARGE",
      message: t("attachmentTooLarge", { size: limitText(limit) }),
      details: [],
    };
  const form = new FormData();
  form.append("file", {
    uri: picked.uri,
    name: picked.name,
    type: picked.mimeType,
  } as unknown as Blob);
  form.append("purpose", purpose);
  let reply: { status: number; json: unknown };
  try {
    reply = await session.postForm("/api/v1/files", form);
  } catch {
    return { ok: false, status: 0, code: "NETWORK", message: "", details: [] };
  }
  if (reply.status >= 200 && reply.status < 300 && reply.json)
    return { ok: true, data: reply.json as UploadedFile };
  const body = (reply.json ?? {}) as {
    error?: { code?: string; message?: string; details?: FieldError[] };
  };
  return {
    ok: false,
    status: reply.status,
    code: body.error?.code ?? `HTTP_${reply.status}`,
    message: body.error?.message ?? "",
    details: body.error?.details ?? [],
  };
}

/** A name that is safe as a file name on the phone. */
export function safeName(name: string): string {
  const cleaned = Array.from(name, (c) =>
    c.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(c) ? "_" : c,
  )
    .join("")
    .replace(/^\.+/, "")
    .trim();
  return (cleaned || "attachment").slice(0, 100);
}

export type OpenResult = "opened" | "failed" | "unavailable";

/** Downloads a file with the session's Authorization header into the cache directory and opens the
 * share/open sheet for it. */
export async function openAttachment(file: { id: string; name: string }): Promise<OpenResult> {
  // The id comes from the server; it becomes part of a path, so it must be a plain UUID.
  if (!isUuid(file.id)) return "failed";
  const result = await call(filesDownload({ path: { file_id: file.id }, parseAs: "arrayBuffer" }));
  if (!result.ok) return "failed";
  return shareDownloaded(file, result.data as unknown as ArrayBuffer);
}

/** Writes downloaded bytes to the cache directory and opens the share/open sheet for them. Used by
 * every download that is not a plain stored file (payslip PDFs come from their own endpoint). */
export async function shareDownloaded(
  file: { id: string; name: string },
  data: ArrayBuffer,
): Promise<OpenResult> {
  if (!isUuid(file.id)) return "failed";
  try {
    // The receiving app may still be reading the previous copy, so it is removed only when the
    // next file is opened (and at sign-out and app start), never right after the share sheet.
    const target = writeCopy(file, data);
    if (!(await Sharing.isAvailableAsync())) return "unavailable";
    await Sharing.shareAsync(target.uri, {
      mimeType: mimeOf(file.name),
      dialogTitle: file.name,
    });
    return "opened";
  } catch {
    return "failed";
  }
}

/** Writes bytes to ``cache/attachments/<id>/<name>`` (replacing what was there). */
export function writeCopy(file: { id: string; name: string }, data: ArrayBuffer): File {
  discard(new Directory(Paths.cache, "attachments"));
  const folder = new Directory(Paths.cache, "attachments", file.id);
  folder.create({ intermediates: true, idempotent: true });
  const target = new File(folder, safeName(file.name));
  if (target.exists) target.delete();
  target.create();
  target.write(new Uint8Array(data));
  return target;
}

/** Removes the cached copy of one file (the viewer does this when it closes). */
export function removeCopy(id: string): void {
  if (!isUuid(id)) return;
  try {
    discard(new Directory(Paths.cache, "attachments", id));
  } catch {
    // Nothing to remove.
  }
}

/** "84 KB" / "1.2 MB". */
export function sizeText(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
