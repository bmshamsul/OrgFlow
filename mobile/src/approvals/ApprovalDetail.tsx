/** One approval request: what is asked (the subject's own summary), the history of decisions and
 * comments, and the actions the server allows (approve, reject with a comment, withdraw). */
import {
  approvalsApprove,
  approvalsCancel,
  approvalsGet,
  approvalsReject,
} from "@orgflow/api-client";
import { Check, ClipboardCheck, Undo2, X } from "lucide-react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { call, errorText, useLoad } from "../admin/api";
import { flash } from "../admin/flash";
import { relativeTime } from "../format";
import { t } from "../strings";
import { space, useTheme } from "../theme";
import {
  Avatar,
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorText,
  ListGroup,
  ListRow,
  PageHeader,
  Screen,
  SectionCard,
  Skeleton,
  Snackbar,
  TextField,
  Txt,
} from "../ui";
import { ApprovalStatus, decisionLabel, visibleSteps, type Detail } from "./common";

type Action = "approve" | "reject" | "withdraw" | null;

export function ApprovalDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const theme = useTheme();
  const loaded = useLoad(() => call(approvalsGet({ path: { request_id: id } })), id);
  const detail = loaded.data as unknown as Detail | null;
  const [action, setAction] = useState<Action>(null);
  const [comment, setComment] = useState("");
  const [commentError, setCommentError] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  function open(next: Action) {
    setAction(next);
    setComment("");
    setCommentError("");
    setError("");
  }

  async function confirm() {
    if (!action) return;
    if (action === "reject" && !comment.trim()) {
      setCommentError(t("rejectCommentRequired"));
      return;
    }
    setBusy(true);
    setError("");
    const path = { request_id: id };
    const body = { comment: comment.trim(), level: detail?.current_level };
    const result = await call(
      action === "approve"
        ? approvalsApprove({ path, body })
        : action === "reject"
          ? approvalsReject({ path, body })
          : approvalsCancel({ path }),
    );
    setBusy(false);
    if (!result.ok) {
      setError(errorText(result));
      // Someone may have decided first: close the dialog and show where the request stands now,
      // so nobody approves the next level without seeing it.
      setAction(null);
      loaded.reload();
      return;
    }
    const done =
      action === "approve"
        ? t("approvalApproved")
        : action === "reject"
          ? t("approvalRejected")
          : t("approvalWithdrawn");
    setAction(null);
    if (action === "withdraw") {
      flash(done);
      router.back();
      return;
    }
    setMessage(done);
    loaded.reload();
  }

  if (!detail)
    return (
      <Screen testID="approval-detail">
        {loaded.failed ? (
          <>
            <ErrorText>{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={loaded.reload} />
          </>
        ) : (
          <View style={styles.gap} testID="approval-loading">
            <Skeleton height={64} />
            <Skeleton height={160} />
          </View>
        )}
      </Screen>
    );

  const steps = visibleSteps(detail);
  const person = detail.requester?.name ?? "";
  const asSuperior = detail.decide_as === "superior";
  const fields = detail.subject.fields ?? [];
  const attachments = detail.subject.attachments ?? [];
  return (
    <Screen
      testID="approval-detail"
      overlay={<Snackbar message={message} onDismiss={() => setMessage("")} />}
    >
      <PageHeader icon={ClipboardCheck} title={detail.title} subtitle={detail.summary}>
        <ApprovalStatus status={detail.status} />
      </PageHeader>

      {detail.status === "blocked" ? (
        <Txt variant="secondary" tone="secondary" testID="approval-blocked">
          {t("approvalBlockedNote")}
        </Txt>
      ) : null}

      {asSuperior ? (
        <Txt variant="secondary" tone="secondary" testID="approval-superior-note">
          {t("approvalSuperiorNote", { name: person })}
        </Txt>
      ) : null}

      {detail.can_decide || detail.can_cancel ? (
        <View style={styles.gap}>
          {detail.can_decide ? (
            <>
              <Button
                label={t("approve")}
                icon={Check}
                onPress={() => open("approve")}
                testID="approval-approve"
              />
              <Button
                label={t("reject")}
                kind="danger"
                icon={X}
                onPress={() => open("reject")}
                testID="approval-reject"
              />
            </>
          ) : null}
          {detail.can_cancel ? (
            <Button
              label={t("withdraw")}
              kind="outlined"
              icon={Undo2}
              onPress={() => open("withdraw")}
              testID="approval-withdraw"
            />
          ) : null}
        </View>
      ) : null}

      {error && !action ? <ErrorText testID="approval-error">{error}</ErrorText> : null}
      <SectionCard title={t("approvalSubject")} padded={false} testID="approval-subject">
        <ListGroup>
          {fields.map((f) => (
            <ListRow
              key={f.key}
              title={f.label}
              value={f.value}
              testID={`approval-field-${f.key}`}
            />
          ))}
          {attachments.map((a) => (
            <ListRow key={a.id} title={t("leaveAttachments")} value={a.name} />
          ))}
          {attachments.length > 0 ? (
            <ListRow
              title={t("approvalAttachmentsWeb")}
              chevron={false}
              testID="approval-attachments-web"
            />
          ) : null}
          <ListRow
            title={t("approvalRequestedBy")}
            value={`${detail.requested_by.name} · ${relativeTime(detail.created_at)}`}
          />
        </ListGroup>
      </SectionCard>

      <SectionCard title={t("approvalHistoryTitle")} padded={false} testID="approval-history">
        {steps.length === 0 ? (
          <EmptyState icon={ClipboardCheck} title={t("approvalNoHistory")} />
        ) : (
          <ListGroup>
            {steps.map((s, index) => {
              const level = detail.levels.find((l) => l.order === s.level);
              const head = level?.name || t("approvalLevel", { level: s.level });
              const who = s.approver?.name ?? "";
              const shown =
                s.decided_as === "superior" ? t("approvalSuperiorOf", { name: who, person }) : who;
              if (s.decided_as === "notice")
                return (
                  <View
                    key={`notice-${index}`}
                    style={styles.step}
                    accessible
                    testID={`approval-step-${index}`}
                  >
                    <View style={styles.flex}>
                      <Txt variant="body" testID="approval-notice-step">
                        {t("approvalNoticeStep")}
                      </Txt>
                      {s.decided_at ? (
                        <Txt variant="secondary" tone="secondary">
                          {relativeTime(s.decided_at)}
                        </Txt>
                      ) : null}
                    </View>
                  </View>
                );
              return (
                <View
                  key={`${s.level}-${s.approver?.id ?? "none"}-${s.decided_as}-${index}`}
                  style={styles.step}
                  accessible
                  accessibilityLabel={`${head}: ${shown}, ${
                    s.decision ? decisionLabel(s.decision) : t("approvalStepWaiting", { name: who })
                  }`}
                  testID={`approval-step-${index}`}
                >
                  <Avatar name={who} id={s.approver?.id ?? ""} size={32} />
                  <View style={styles.flex}>
                    <Txt variant="caption" tone="muted">
                      {head}
                    </Txt>
                    <Txt variant="body">{shown}</Txt>
                    {s.escalated_from ? (
                      <Txt
                        variant="secondary"
                        tone="secondary"
                        testID={`approval-escalated-${index}`}
                      >
                        {t(
                          s.escalation_reason === "inactive_employee"
                            ? "approvalEscalatedInactive"
                            : s.escalation_reason === "decided_earlier"
                              ? "approvalEscalatedDecided"
                              : "approvalEscalated",
                          { name: who, from: s.escalated_from.name },
                        )}
                      </Txt>
                    ) : null}
                    <Txt
                      variant="secondary"
                      style={{
                        color:
                          s.decision === "approved"
                            ? theme.success
                            : s.decision === "rejected"
                              ? theme.danger
                              : theme.textSecondary,
                      }}
                    >
                      {s.decision
                        ? `${decisionLabel(s.decision)}${s.decided_at ? ` · ${relativeTime(s.decided_at)}` : ""}`
                        : t("approvalStepWaiting", { name: who })}
                    </Txt>
                    {s.comment ? (
                      <Txt variant="secondary" tone="secondary">
                        {s.comment}
                      </Txt>
                    ) : null}
                  </View>
                </View>
              );
            })}
          </ListGroup>
        )}
      </SectionCard>

      {detail.comments.length ? (
        <SectionCard title={t("approvalComments")} padded={false}>
          <ListGroup>
            {detail.comments.map((c) => (
              <ListRow
                key={c.id}
                title={`${c.author.name} · ${relativeTime(c.created_at)}`}
                value={c.body}
              />
            ))}
          </ListGroup>
        </SectionCard>
      ) : null}

      <ConfirmDialog
        visible={action !== null}
        title={
          action === "approve"
            ? t("approveTitle")
            : action === "reject"
              ? t("rejectTitle")
              : t("withdrawTitle")
        }
        body={
          action === "approve"
            ? [asSuperior ? t("approvalDecidingAsSuperior", { name: person }) : "", detail.summary]
                .filter(Boolean)
                .join("\n")
            : action === "reject"
              ? [
                  asSuperior ? t("approvalDecidingAsSuperior", { name: person }) : "",
                  t("rejectBody"),
                ]
                  .filter(Boolean)
                  .join("\n")
              : t("withdrawBody")
        }
        confirmLabel={
          action === "approve" ? t("approve") : action === "reject" ? t("reject") : t("withdraw")
        }
        danger={action !== "approve"}
        busy={busy}
        error={error}
        onConfirm={() => void confirm()}
        onCancel={() => setAction(null)}
        testID="approval-confirm"
      >
        {action === "approve" || action === "reject" ? (
          <TextField
            label={action === "reject" ? t("rejectComment") : t("approveComment")}
            value={comment}
            onChangeText={setComment}
            multiline
            error={commentError}
            testID="approval-comment"
          />
        ) : null}
      </ConfirmDialog>
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: space.md },
  flex: { flex: 1 },
  step: { flexDirection: "row", gap: space.md, padding: space.lg, alignItems: "flex-start" },
});
