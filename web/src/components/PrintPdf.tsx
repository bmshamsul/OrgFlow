/**
 * "Print / PDF" on the detail page of a business record (print designs D2): opens the record's
 * printable PDF, drawn by the server with the company print design, in the in-app viewer. The
 * server decides who may print (the same people who may open the record); this button only
 * shows where the page already shows the record.
 */
import { Printer } from "lucide-react";
import { useState } from "react";

import { t } from "../strings";
import { FileViewer } from "./FileViewer";
import { Button } from "./ui";

export function PrintButton({
  path,
  name,
  describe,
}: {
  path: string;
  name: string;
  /** What a row prints, so that several buttons on a page are told apart. */
  describe?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        icon={Printer}
        aria-label={describe ? `${t("printPdf")}: ${describe}` : undefined}
        onClick={() => setOpen(true)}
      >
        {t("printPdf")}
      </Button>
      {open ? (
        <FileViewer
          file={{
            id: path,
            name,
            content_type: "application/pdf",
            previewable: true,
            can_download: true,
          }}
          paths={{ view: path, download: path }}
          canDownload
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}
