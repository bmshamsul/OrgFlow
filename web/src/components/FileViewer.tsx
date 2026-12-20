/**
 * Opens a file inside the application (PO decision 2026-12-20, items 1 and 3).
 *
 * PDF, images, video and audio are shown in a large dialog; everything else is only downloaded, and
 * only by people who may download. A person with the Documents "open only" level sees a watermark
 * with their name, email and the time of opening over the file. The watermark is a deterrent, not
 * a lock: a screenshot or a photo of the screen still shows what the screen shows, which is why
 * the server also records every open of a Documents file and names the viewer in a header.
 */
import { Download, Paperclip, X } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";

import { t } from "../strings";
import { useSession } from "../session";
import { formatDateTime } from "../format";
import { Modal } from "./Dialog";
import { downloadFrom } from "./download";
import { IconButton } from "./ui";

export type FileRef = {
  id: string;
  name: string;
  size?: number;
  content_type?: string;
  previewable?: boolean;
  can_download?: boolean;
};

/** Where a file is opened and downloaded: the generic file routes unless the owner module has
 * its own (Documents does, so that a confidential folder is audited). */
export type FilePaths = { view: string; download: string };

export const filePaths = (id: string): FilePaths => ({
  view: `/api/v1/files/${id}/view`,
  download: `/api/v1/files/${id}`,
});

type Kind = "pdf" | "image" | "video" | "audio" | null;

export function kindOf(contentType: string | undefined): Kind {
  const type = (contentType ?? "").toLowerCase();
  if (type === "application/pdf") return "pdf";
  if (/^image\/(png|jpeg|gif|webp)$/.test(type)) return "image";
  if (/^video\/(mp4|webm)$/.test(type)) return "video";
  if (/^audio\/(mpeg|mp4|ogg|wav)$/.test(type)) return "audio";
  return null;
}

export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Repeating diagonal text over the viewer. Pointer events pass through to the file. */
export function Watermark({ text }: { text: string }) {
  const rows = useMemo(() => Array.from({ length: 60 }, (_, index) => index), []);
  return (
    <div className="watermark" aria-hidden="true" data-testid="watermark">
      <div className="watermark-grid">
        {rows.map((row) => (
          <span key={row}>{text}</span>
        ))}
      </div>
    </div>
  );
}

function Stage({
  file,
  paths,
  watermark,
  canDownload,
}: {
  file: FileRef;
  paths: FilePaths;
  watermark: string | null;
  canDownload: boolean;
}) {
  const kind = kindOf(file.content_type);
  const [failed, setFailed] = useState(false);
  const [full, setFull] = useState(false);
  const block =
    watermark !== null
      ? (event: { preventDefault: () => void }) => event.preventDefault()
      : undefined;
  let body: ReactNode = null;
  if (failed) {
    body = (
      <p role="alert" className="field-error viewer-message">
        {t("viewerFailed")}
      </p>
    );
  } else if (kind === "pdf") {
    body = <iframe title={file.name} src={paths.view} className="viewer-frame" />;
  } else if (kind === "image") {
    body = (
      <button
        type="button"
        className={`viewer-zoom${full ? " viewer-zoom-full" : ""}`}
        aria-pressed={full}
        aria-label={full ? t("viewerFitScreen") : t("viewerFullSize")}
        onClick={() => setFull((value) => !value)}
      >
        <img
          src={paths.view}
          alt={file.name}
          className="viewer-image"
          draggable={false}
          onContextMenu={block}
          onError={() => setFailed(true)}
        />
      </button>
    );
  } else if (kind === "video") {
    body = (
      <video
        className="viewer-media"
        src={paths.view}
        controls
        controlsList={canDownload ? undefined : "nodownload noremoteplayback"}
        disablePictureInPicture={!canDownload}
        onContextMenu={block}
        onError={() => setFailed(true)}
        aria-label={file.name}
      />
    );
  } else if (kind === "audio") {
    body = (
      <audio
        className="viewer-audio"
        src={paths.view}
        controls
        controlsList={canDownload ? undefined : "nodownload"}
        onContextMenu={block}
        onError={() => setFailed(true)}
        aria-label={file.name}
      />
    );
  }
  return (
    <div className="viewer-stage">
      {body}
      {watermark !== null && !failed ? <Watermark text={watermark} /> : null}
    </div>
  );
}

export function FileViewer({
  file,
  paths,
  watermark = false,
  canDownload,
  onClose,
}: {
  file: FileRef;
  paths: FilePaths;
  /** Overlay the viewer's name, email and time (Documents' "open only"). */
  watermark?: boolean;
  canDownload: boolean;
  onClose: () => void;
}) {
  const { me } = useSession();
  const [opened] = useState(() => new Date());
  const [failed, setFailed] = useState(false);
  const mark = useMemo(() => {
    if (!watermark || !me) return null;
    const who = me.employee?.full_name || me.user.display_name || me.user.email;
    const name = who === me.user.email ? who : `${who} · ${me.user.email}`;
    return `${name} · ${formatDateTime(opened)}`;
  }, [watermark, me, opened]);
  return (
    <Modal open title={file.name} onClose={onClose} viewer>
      <div className="viewer">
        <div className="viewer-bar">
          {watermark ? <span className="viewer-note">{t("viewerOpenOnly")}</span> : <span />}
          <div className="viewer-actions">
            {canDownload ? (
              <IconButton
                icon={Download}
                label={t("fileDownload", { name: file.name })}
                onClick={() => {
                  setFailed(false);
                  downloadFrom(paths.download, file.name).catch(() => setFailed(true));
                }}
              />
            ) : null}
            <IconButton icon={X} label={t("fileClose")} onClick={onClose} />
          </div>
        </div>
        {failed ? (
          <p role="alert" className="field-error">
            {t("downloadFailed")}
          </p>
        ) : null}
        <Stage file={file} paths={paths} watermark={mark} canDownload={canDownload} />
      </div>
    </Modal>
  );
}

/**
 * One file in a list. A file the application can show opens in the viewer (a name button), with a
 * download button beside it when the person may download. Any other type is only downloaded; a
 * person who may not download it sees a note instead.
 */
export function FileItem({
  file,
  paths,
  watermark = false,
  showSize = true,
}: {
  file: FileRef;
  paths?: FilePaths;
  watermark?: boolean;
  showSize?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const where = paths ?? filePaths(file.id);
  const canDownload = file.can_download ?? true;
  const previewable = file.previewable ?? kindOf(file.content_type) !== null;
  const size =
    showSize && file.size ? <span className="muted"> ({sizeText(file.size)})</span> : null;
  const download = () => {
    setFailed(false);
    downloadFrom(where.download, file.name).catch(() => setFailed(true));
  };
  return (
    <>
      <span className="file-item">
        {previewable ? (
          <>
            <button
              type="button"
              className="link-button"
              aria-label={t("fileOpen", { name: file.name })}
              onClick={() => setOpen(true)}
            >
              <Paperclip size={14} aria-hidden="true" />
              {file.name}
              {size}
            </button>
            {canDownload ? (
              <IconButton
                icon={Download}
                label={t("fileDownload", { name: file.name })}
                onClick={download}
              />
            ) : null}
          </>
        ) : canDownload ? (
          <button type="button" className="link-button" onClick={download}>
            <Paperclip size={14} aria-hidden="true" />
            {file.name}
            {size}
            <Download size={14} aria-hidden="true" />
          </button>
        ) : (
          <span className="file-item-note">
            <Paperclip size={14} aria-hidden="true" />
            {file.name}
            <small className="muted"> {t("fileNoCopy")}</small>
          </span>
        )}
      </span>
      {failed ? (
        <small role="alert" className="field-error">
          {t("downloadFailed")}
        </small>
      ) : null}
      {open ? (
        <FileViewer
          file={file}
          paths={where}
          watermark={watermark}
          canDownload={canDownload}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}
