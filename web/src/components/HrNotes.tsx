/** Notes about an employee: HR with the right and the people above the person (never the person). */
import {
  hrEmployeeNoteRights,
  hrEmployeeNotesCreate,
  hrEmployeeNotesList,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { StickyNote } from "lucide-react";
import { useState, type FormEvent } from "react";

import { ApiError, call } from "../api";
import { formatDateTime } from "../format";
import { t } from "../strings";
import { TextArea } from "./LeaveBits";
import { useToast } from "./Toast";
import { Button, EmptyState, ErrorBanner, Loading, Pager, SectionCard, StatusPill } from "./ui";

const PAGE_SIZE = 10;
const MAX_NOTE = 2000;

type NoteRow = {
  id: string;
  body: string;
  visibility?: "shared" | "private";
  author: { id: string | null; display_name: string; job_title: string };
  created_at: string;
};

/** Whether the signed-in person may read and add notes about this employee (the server decides). */
export function useNoteRights(employeeId: string, enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: ["hr", "note-rights", employeeId],
    retry: false,
    queryFn: async () => call(hrEmployeeNoteRights({ path: { employee_id: employeeId } })),
  });
}

export function NotesPanel({
  employeeId,
  personName,
  canAdd,
}: {
  employeeId: string;
  personName: string;
  canAdd: boolean;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [pageNumber, setPageNumber] = useState(1);
  const [text, setText] = useState("");
  const [visibility, setVisibility] = useState<"shared" | "private">("shared");
  const [problem, setProblem] = useState("");
  const list = useQuery({
    queryKey: ["hr", "notes", employeeId, pageNumber],
    retry: false,
    queryFn: async () => {
      const result = await call(
        hrEmployeeNotesList({
          path: { employee_id: employeeId },
          query: { page: pageNumber, page_size: PAGE_SIZE },
        }),
      );
      return { ...result, results: result.results as unknown as NoteRow[] };
    },
  });
  const create = useMutation({
    mutationFn: () =>
      call(
        hrEmployeeNotesCreate({
          path: { employee_id: employeeId },
          body: { body: text.trim(), visibility },
        }),
      ),
    onSuccess: async () => {
      setText("");
      setVisibility("shared");
      setPageNumber(1);
      await queryClient.invalidateQueries({ queryKey: ["hr", "notes", employeeId] });
      toast(t("hrNoteAdded"));
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim()) {
      setProblem(t("hrNoteRequired"));
      return;
    }
    setProblem("");
    create.mutate();
  };
  const rows = list.data?.results ?? [];
  const bodyError =
    create.error instanceof ApiError && create.error.details.length ? null : create.error;
  return (
    <SectionCard title={t("hrNotesTitle")} description={t("hrNotesIntro")}>
      {canAdd ? (
        <form noValidate className="form-stack" onSubmit={submit}>
          <ErrorBanner error={bodyError} />
          <TextArea
            label={t("hrNoteLabel")}
            value={text}
            maxLength={MAX_NOTE}
            onChange={(event) => setText(event.target.value)}
            error={problem || undefined}
          />
          <fieldset className="form-stack">
            <legend>{t("hrNoteVisibility")}</legend>
            {(["shared", "private"] as const).map((choice) => (
              <label key={choice} className="choice-row">
                <input
                  type="radio"
                  name="note-visibility"
                  value={choice}
                  checked={visibility === choice}
                  onChange={() => setVisibility(choice)}
                />
                <span>
                  {choice === "shared"
                    ? t("hrNoteVisibilityShared", { name: personName })
                    : t("hrNoteVisibilityPrivate")}
                </span>
              </label>
            ))}
          </fieldset>
          <div className="form-actions">
            <Button type="submit" busy={create.isPending}>
              {t("hrNoteSave")}
            </Button>
          </div>
        </form>
      ) : null}
      {list.isPending ? (
        <Loading />
      ) : list.error ? (
        <ErrorBanner error={list.error} />
      ) : rows.length === 0 ? (
        <EmptyState icon={StickyNote} title={t("hrNotesEmpty")} body={t("hrNotesEmptyBody")} />
      ) : (
        <>
          <ul className="hr-note-list" aria-label={t("hrNotesTitle")}>
            {rows.map((note) => (
              <li key={note.id} className="hr-note">
                <p className="hr-note-head">
                  <strong>{note.author.display_name}</strong>
                  {note.author.job_title ? (
                    <span className="muted"> · {note.author.job_title}</span>
                  ) : null}
                  <time dateTime={note.created_at} className="muted">
                    {" · "}
                    {formatDateTime(note.created_at)}
                  </time>
                  {note.visibility === "private" ? (
                    <span className="muted">
                      {" · "}
                      <StatusPill tone="neutral">{t("hrNoteOnlyMe")}</StatusPill>
                    </span>
                  ) : null}
                </p>
                <p className="hr-multiline">{note.body}</p>
              </li>
            ))}
          </ul>
          {(list.data?.count ?? 0) > PAGE_SIZE ? (
            <Pager
              page={pageNumber}
              pageSize={PAGE_SIZE}
              count={list.data?.count ?? 0}
              onPage={setPageNumber}
            />
          ) : null}
        </>
      )}
    </SectionCard>
  );
}
