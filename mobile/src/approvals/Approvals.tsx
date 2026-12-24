/** Approvals: what waits for my decision, and the requests I submitted or decided. */
import { approvalsHistory, approvalsInbox, type ApprovalRequestSummary } from "@orgflow/api-client";
import { ClipboardCheck } from "lucide-react-native";
import { router } from "expo-router";
import { useCallback, useRef } from "react";
import { StyleSheet, View } from "react-native";
import { useFocusEffect } from "expo-router";

import { useParamState } from "../paramState";
import { call } from "../admin/api";
import { useFeed } from "../admin/paging";
import { relativeTime } from "../format";
import { t } from "../strings";
import { space } from "../theme";
import {
  Button,
  EmptyState,
  ErrorText,
  ListGroup,
  ListRow,
  Screen,
  SectionCard,
  SegmentedControl,
  SkeletonRows,
  Txt,
} from "../ui";
import { ApprovalStatus, type RequestRow } from "./common";

const PAGE_SIZE = 25;

export function ApprovalsScreen() {
  const [mode, setMode] = useParamState("mode", "inbox");
  const feed = useFeed<ApprovalRequestSummary, number>(async (page) => {
    const number = page ?? 1;
    const query = { page: number, page_size: PAGE_SIZE };
    const result = await call(
      mode === "mine"
        ? approvalsHistory({ query })
        : approvalsInbox({ query: mode === "team" ? { ...query, scope: "team" } : query }),
    );
    if (!result.ok) return result;
    const next = number * PAGE_SIZE < result.data.count ? number + 1 : null;
    return { ok: true, data: { rows: result.data.results, next, count: result.data.count } };
  }, mode);

  // Back from a decision: the list changed.
  const seen = useRef(false);
  const { reload } = feed;
  useFocusEffect(
    useCallback(() => {
      if (seen.current) reload();
      seen.current = true;
    }, [reload]),
  );

  return (
    <Screen testID="approvals">
      <SegmentedControl
        value={mode}
        onChange={setMode}
        segments={[
          { key: "inbox", label: t("approvalsInbox"), testID: "approvals-inbox" },
          { key: "team", label: t("approvalsTeam"), testID: "approvals-team" },
          { key: "mine", label: t("approvalsMine"), testID: "approvals-mine" },
        ]}
      />
      {mode === "team" ? (
        <Txt variant="secondary" tone="secondary" testID="approvals-team-hint">
          {t("approvalsTeamHint")}
        </Txt>
      ) : null}
      <SectionCard padded={false}>
        {feed.loading ? (
          <SkeletonRows count={4} />
        ) : feed.failed ? (
          <View style={styles.pad}>
            <ErrorText>{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={reload} />
          </View>
        ) : feed.rows.length === 0 ? (
          <EmptyState
            icon={ClipboardCheck}
            title={
              mode === "inbox"
                ? t("approvalsEmptyInbox")
                : mode === "team"
                  ? t("approvalsEmptyTeam")
                  : t("approvalsEmptyMine")
            }
            testID="approvals-empty"
          />
        ) : (
          <ListGroup>
            {feed.rows.map((raw) => {
              const r = raw as unknown as RequestRow;
              return (
                <ListRow
                  key={r.id}
                  title={r.title}
                  subtitle={[
                    mode === "team" && r.requester
                      ? t("approvalForPerson", { name: r.requester.name })
                      : "",
                    r.summary,
                    relativeTime(r.created_at),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  trailing={mode !== "inbox" ? <ApprovalStatus status={r.status} /> : undefined}
                  onPress={() => router.push({ pathname: "/approval/[id]", params: { id: r.id } })}
                  testID={`approval-${r.id}`}
                />
              );
            })}
          </ListGroup>
        )}
        {feed.hasMore ? (
          <View style={styles.pad}>
            <Button
              label={t("loadMore")}
              kind="outlined"
              busy={feed.loadingMore}
              onPress={feed.more}
              testID="approvals-load-more"
            />
          </View>
        ) : null}
      </SectionCard>
    </Screen>
  );
}

const styles = StyleSheet.create({ pad: { padding: space.lg, gap: space.md } });
