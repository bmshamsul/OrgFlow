/** Notes about an employee: HR with the right and the people above the person (never the person).
 * A note cannot be edited or deleted. */
import { NotebookPen } from "lucide-react-native";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { errorText, type Outcome } from "../admin/api";
import { useFeed } from "../admin/paging";
import { longDay } from "../format";
import { t } from "../strings";
import { space } from "../theme";
import {
  Body,
  Button,
  EmptyState,
  ErrorText,
  ListGroup,
  ListRow,
  RadioRow,
  SectionCard,
  SkeletonRows,
  TextField,
} from "../ui";
import { PAGE_SIZE, addNote, loadNotes } from "./api";
import type { EmployeeNote } from "./model";

const MAX_NOTE = 2000;

/** "21 Dec 2026 · 14:05" in the phone's time zone. */
function when(iso: string): string {
  const date = new Date(iso);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${longDay(iso.slice(0, 10)) ?? ""} · ${hh}:${mm}`;
}

export function HrNotes({
  employeeId,
  personName,
  canAdd,
  notify,
}: {
  employeeId: string;
  personName: string;
  canAdd: boolean;
  notify: (message: string) => void;
}) {
  const feed = useFeed<EmployeeNote, number>(async (page) => {
    const number = page ?? 1;
    const result = await loadNotes(employeeId, number);
    if (!result.ok) return result;
    const next = number * PAGE_SIZE < result.data.count ? number + 1 : null;
    return { ok: true, data: { rows: result.data.results, next, count: result.data.count } };
  }, employeeId);
  const [text, setText] = useState("");
  const [visibility, setVisibility] = useState<"shared" | "private">("shared");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);

  async function save() {
    if (!text.trim()) {
      setProblem(t("hrNotesRequired"));
      return;
    }
    setProblem("");
    setBusy(true);
    setFailure(null);
    const result = await addNote(employeeId, text.trim(), visibility);
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    setText("");
    setVisibility("shared");
    notify(t("hrNotesAdded"));
    feed.reload();
  }

  return (
    <View style={styles.stack} testID="hr-notes">
      <Body tone="secondary">{t("hrNotesIntro")}</Body>
      {canAdd ? (
        <View style={styles.stack}>
          <TextField
            label={t("hrNotesLabel")}
            value={text}
            onChangeText={setText}
            multiline
            numberOfLines={4}
            maxLength={MAX_NOTE}
            textAlignVertical="top"
            error={problem}
            testID="hr-notes-text"
          />
          <View accessibilityRole="radiogroup" accessibilityLabel={t("hrNotesVisibility")}>
            <RadioRow
              label={t("hrNotesShared", { name: personName })}
              checked={visibility === "shared"}
              onChange={() => setVisibility("shared")}
              testID="hr-notes-shared"
            />
            <RadioRow
              label={t("hrNotesPrivate")}
              checked={visibility === "private"}
              onChange={() => setVisibility("private")}
              testID="hr-notes-private"
            />
          </View>
          {failure && !failure.ok ? (
            <ErrorText testID="hr-notes-error">{errorText(failure)}</ErrorText>
          ) : null}
          <Button
            label={t("hrNotesSave")}
            busy={busy}
            onPress={() => void save()}
            testID="hr-notes-save"
          />
        </View>
      ) : null}
      <SectionCard padded={false}>
        {feed.loading ? (
          <SkeletonRows count={3} />
        ) : feed.failed ? (
          <View style={styles.pad}>
            <ErrorText testID="hr-notes-load-error">{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={feed.reload} />
          </View>
        ) : feed.rows.length === 0 ? (
          <EmptyState icon={NotebookPen} title={t("hrNotesEmpty")} testID="hr-notes-empty" />
        ) : (
          <ListGroup>
            {feed.rows.map((note) => (
              <ListRow
                key={note.id}
                title={note.body}
                subtitle={[
                  note.visibility === "private" ? t("hrNotesPrivate") : "",
                  note.author.display_name,
                  note.author.job_title,
                  when(note.created_at),
                ]
                  .filter(Boolean)
                  .join(" · ")}
                testID={`hr-note-${note.id}`}
              />
            ))}
          </ListGroup>
        )}
      </SectionCard>
      {feed.hasMore ? (
        <Button
          label={t("loadMore")}
          kind="outlined"
          busy={feed.loadingMore}
          onPress={feed.more}
          testID="hr-notes-more"
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.lg },
  pad: { padding: space.lg, gap: space.md },
});
