/** Employment history as a timeline, newest first. Changes of placement, manager, job title and
 * status are recorded by the system; people with hr.history.manage add notes and confirmations. */
import { hrEmployeeHistoryCreate } from "@orgflow/api-client";
import {
  ArrowLeftRight,
  BadgeCheck,
  Briefcase,
  History,
  NotebookPen,
  Plus,
  UserCheck,
  Users,
  type LucideIcon,
} from "lucide-react-native";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { errorText, fieldErrors, type Outcome } from "../admin/api";
import { useFeed } from "../admin/paging";
import { FormSheet } from "../admin/QuickCreate";
import { capitalize, longDay } from "../format";
import { t } from "../strings";
import { space } from "../theme";
import {
  Button,
  DateField,
  EmptyState,
  ErrorText,
  ListGroup,
  ListRow,
  SectionCard,
  SegmentedControl,
  SkeletonRows,
  TextField,
} from "../ui";
import { PAGE_SIZE, hrCall, loadHistory } from "./api";
import type { HistoryEvent } from "./model";

const text = (value: unknown): string => (typeof value === "string" ? value : "");
const join = (parts: string[], by = ", "): string => parts.filter(Boolean).join(by);

/** One event as a sentence. */
export function eventSentence(event: HistoryEvent): string {
  const d = event.details;
  switch (event.kind) {
    case "joined": {
      const place = join([text(d.job_title), join([text(d.department), text(d.branch)])], " · ");
      return place ? t("hrEventJoined", { place }) : t("hrEventJoinedPlain");
    }
    case "transfer": {
      const from = join([text(d.from_department), text(d.from_branch)]);
      const to = join([text(d.to_department), text(d.to_branch)]);
      return t("hrEventTransfer", { from: from || t("hrNoPlace"), to: to || t("hrNoPlace") });
    }
    case "manager_change": {
      const from = text(d.from);
      const to = text(d.to);
      if (to && from) return t("hrEventManagerChanged", { from, to });
      if (to) return t("hrEventManagerSet", { to });
      return t("hrEventManagerCleared", { from });
    }
    case "job_title_change":
      return t("hrEventTitle", { from: text(d.from) || t("none"), to: text(d.to) || t("none") });
    case "status_change":
      return t("hrEventStatus", { to: capitalize(text(d.to)) });
    case "confirmation":
      return t("hrEventConfirmation");
    case "note":
      return t("hrEventNote");
    default:
      return capitalize(event.kind.replace(/_/g, " "));
  }
}

const ICONS: Record<string, LucideIcon> = {
  joined: UserCheck,
  transfer: ArrowLeftRight,
  manager_change: Users,
  job_title_change: Briefcase,
  status_change: UserCheck,
  confirmation: BadgeCheck,
  note: NotebookPen,
};

export function HrHistory({
  employeeId,
  canManage,
  notify,
}: {
  employeeId: string | null;
  canManage: boolean;
  notify: (message: string) => void;
}) {
  const feed = useFeed<HistoryEvent, number>(async (page) => {
    const number = page ?? 1;
    const result = await loadHistory(employeeId, number);
    if (!result.ok) return result;
    const next = number * PAGE_SIZE < result.data.count ? number + 1 : null;
    return { ok: true, data: { rows: result.data.results, next, count: result.data.count } };
  }, employeeId ?? "me");
  const [adding, setAdding] = useState(false);

  return (
    <View style={styles.stack} testID="hr-history">
      {canManage && employeeId ? (
        <Button
          label={t("hrAddNote")}
          icon={Plus}
          kind="tonal"
          onPress={() => setAdding(true)}
          testID="hr-add-note"
        />
      ) : null}
      <SectionCard padded={false}>
        {feed.loading ? (
          <SkeletonRows count={3} />
        ) : feed.failed ? (
          <View style={styles.pad}>
            <ErrorText testID="hr-history-error">{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={feed.reload} />
          </View>
        ) : feed.rows.length === 0 ? (
          <EmptyState icon={History} title={t("hrNoHistory")} testID="hr-history-empty" />
        ) : (
          <ListGroup>
            {feed.rows.map((event) => {
              const note = text(event.details.text);
              return (
                <ListRow
                  key={event.id}
                  icon={ICONS[event.kind] ?? History}
                  title={eventSentence(event)}
                  subtitle={join(
                    [
                      note,
                      join(
                        [
                          longDay(event.effective_date) ?? "",
                          event.created_by?.display_name
                            ? t("hrBy", { name: event.created_by.display_name })
                            : "",
                        ],
                        " · ",
                      ),
                    ],
                    "\n",
                  )}
                  testID={`hr-event-${event.id}`}
                />
              );
            })}
          </ListGroup>
        )}
      </SectionCard>
      {feed.hasMore ? (
        <Button
          label={t("loadMore")}
          kind="outlined"
          busy={feed.loadingMore}
          onPress={feed.more}
          testID="hr-history-more"
        />
      ) : null}
      {employeeId ? (
        <NoteSheet
          key={adding ? "open" : "closed"}
          employeeId={employeeId}
          visible={adding}
          onClose={() => setAdding(false)}
          onSaved={() => {
            setAdding(false);
            notify(t("hrNoteAdded"));
            feed.reload();
          }}
        />
      ) : null}
    </View>
  );
}

function NoteSheet({
  employeeId,
  visible,
  onClose,
  onSaved,
}: {
  employeeId: string;
  visible: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [kind, setKind] = useState<"note" | "confirmation">("note");
  const [date, setDate] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const [problem, setProblem] = useState("");
  const fields = fieldErrors(failure);

  async function save() {
    if (kind === "note" && !body.trim()) {
      setProblem(t("hrNoteRequired"));
      return;
    }
    setProblem("");
    setBusy(true);
    setFailure(null);
    const result = await hrCall<unknown>(
      hrEmployeeHistoryCreate({
        path: { employee_id: employeeId },
        body: {
          kind,
          text: body.trim(),
          ...(date ? { effective_date: date } : {}),
        },
      }),
    );
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    onSaved();
  }

  return (
    <FormSheet visible={visible} title={t("hrAddNote")} onClose={onClose} testID="hr-note-sheet">
      <SegmentedControl
        value={kind}
        onChange={(key) => setKind(key as "note" | "confirmation")}
        segments={[
          { key: "note", label: t("hrKindNote"), testID: "hr-note-kind-note" },
          {
            key: "confirmation",
            label: t("hrKindConfirmation"),
            testID: "hr-note-kind-confirmation",
          },
        ]}
      />
      <DateField
        label={t("hrEffectiveDate")}
        value={date}
        onChange={setDate}
        error={fields.effective_date}
        helper={t("hrEffectiveDateHelp")}
        testID="hr-note-date"
      />
      <TextField
        label={kind === "note" ? t("hrNoteText") : t("hrNoteTextOptional")}
        value={body}
        onChangeText={setBody}
        multiline
        numberOfLines={4}
        textAlignVertical="top"
        error={problem || fields.text}
        testID="hr-note-text"
      />
      {failure && !failure.ok && Object.keys(fields).length === 0 ? (
        <ErrorText testID="hr-note-error">{errorText(failure)}</ErrorText>
      ) : null}
      <View style={styles.sheetActions}>
        <Button
          label={t("cancel")}
          kind="text"
          fullWidth={false}
          onPress={onClose}
          testID="hr-note-cancel"
        />
        <Button
          label={t("save")}
          fullWidth={false}
          busy={busy}
          onPress={() => void save()}
          testID="hr-note-save"
        />
      </View>
    </FormSheet>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.lg },
  pad: { padding: space.lg, gap: space.md },
  sheetActions: { flexDirection: "row", justifyContent: "flex-end", gap: space.sm },
});
