/** Failed background jobs (web Jobs.tsx): what failed, the error, and a retry for people who hold
 * jobs.failed.retry. */
import { jobsFailedList, jobsFailedRetry, type FailedJob } from "@orgflow/api-client";
import { CircleCheck } from "lucide-react-native";
import { useCallback, useState } from "react";
import { StyleSheet, View } from "react-native";

import { relativeTime } from "../format";
import { useSession } from "../SessionContext";
import { hasMessage, t } from "../strings";
import { space } from "../theme";
import {
  Button,
  EmptyState,
  ErrorText,
  Screen,
  SectionCard,
  SkeletonRows,
  Snackbar,
  Txt,
} from "../ui";
import { call, errorText } from "./api";
import { useFeed } from "./paging";
import { can } from "./permissions";

const PAGE_SIZE = 20;

export function taskLabel(task: string): string {
  const key = `jobTask.${task}`;
  return hasMessage(key) ? t(key) : task;
}

export function FailedJobs() {
  const { me } = useSession();
  const canRetry = can(me, "jobs.failed.retry");
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const feed = useFeed<FailedJob, number>(async (page) => {
    const number = page ?? 1;
    const result = await call(jobsFailedList({ query: { page: number, page_size: PAGE_SIZE } }));
    if (!result.ok) return result;
    const next = number * PAGE_SIZE < result.data.count ? number + 1 : null;
    return { ok: true, data: { rows: result.data.results, next, count: result.data.count } };
  }, "failed-jobs");
  const { reload } = feed;

  const retry = useCallback(
    async (job: FailedJob) => {
      setBusy(job.id);
      setProblem("");
      const result = await call(jobsFailedRetry({ path: { job_id: job.id } }));
      setBusy(null);
      if (result.ok) {
        setMessage(t("jobsRetried"));
        reload();
      } else setProblem(errorText(result));
    },
    [reload],
  );

  return (
    <Screen
      testID="failed-jobs"
      overlay={<Snackbar message={message} onDismiss={() => setMessage("")} />}
    >
      {problem ? <ErrorText testID="jobs-problem">{problem}</ErrorText> : null}
      <SectionCard padded={false}>
        {feed.loading ? (
          <SkeletonRows count={3} />
        ) : feed.failed ? (
          <View style={styles.pad}>
            <ErrorText>{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={reload} testID="jobs-reload" />
          </View>
        ) : feed.rows.length === 0 ? (
          <EmptyState
            icon={CircleCheck}
            title={t("jobsEmptyTitle")}
            body={t("jobsEmptyBody")}
            testID="jobs-empty"
          />
        ) : (
          feed.rows.map((job) => (
            <View key={job.id} style={styles.row} testID={`job-${job.id}`}>
              <Txt variant="cardTitle">{taskLabel(job.task)}</Txt>
              <Txt variant="secondary" tone="secondary">
                {[
                  t("jobsFailedAt", { when: relativeTime(job.finished_at ?? job.created_at) }),
                  t("jobsAttempts", { attempts: job.attempts, max: job.max_attempts }),
                  job.module,
                ].join(" · ")}
              </Txt>
              <Txt variant="secondary" tone="danger">
                {job.last_error}
              </Txt>
              {canRetry ? (
                <Button
                  label={t("jobsRetry")}
                  kind="outlined"
                  busy={busy === job.id}
                  onPress={() => void retry(job)}
                  testID={`job-retry-${job.id}`}
                />
              ) : null}
            </View>
          ))
        )}
        {feed.hasMore ? (
          <View style={styles.pad}>
            <Button
              label={t("loadMore")}
              kind="outlined"
              busy={feed.loadingMore}
              onPress={feed.more}
              testID="jobs-load-more"
            />
          </View>
        ) : null}
      </SectionCard>
    </Screen>
  );
}

const styles = StyleSheet.create({
  pad: { padding: space.lg, gap: space.md },
  row: { padding: space.lg, gap: space.sm },
});
