/** "Print / PDF" on the screen of a business record (print designs D2): opens the printable PDF the
 * server draws with the company print design in the phone's viewer (react-native-pdf), with the
 * share sheet for a copy. The server decides who may print: the people who may open the record. */
import { Printer } from "lucide-react-native";
import { useState } from "react";

import type { Outcome } from "../admin/api";
import { t } from "../strings";
import { Button } from "../ui";
import { FileViewerModal } from "../viewer/FileViewerModal";

export function PrintPdfButton({
  id,
  name,
  load,
  testID,
}: {
  /** The record's id: a UUID, used only to name the cached copy. */
  id: string;
  name: string;
  load: () => Promise<Outcome<unknown>>;
  testID: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        label={t("printPdf")}
        kind="outlined"
        icon={Printer}
        onPress={() => setOpen(true)}
        testID={testID}
      />
      {open ? (
        <FileViewerModal
          file={{ id, name, content_type: "application/pdf" }}
          source={{ kind: "load", load }}
          watermark={null}
          canDownload
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}
