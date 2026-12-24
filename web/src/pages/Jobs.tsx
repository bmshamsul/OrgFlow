import { useQueryPage } from "../queryState";
import { jobsFailedList, jobsFailedRetry, type FailedJob } from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, RotateCcw } from "lucide-react";

import { call } from "../api";
import { useToast } from "../components/Toast";
import {
  Button,
  EmptyState,
  ErrorBanner,
  Page,
  Pager,
  RelativeTime,
  SectionCard,
  SkeletonRows,
  TableWrap,
} from "../components/ui";
import { can } from "../permissions";
import { useSession } from "../session";
import { hasMessage, t } from "../strings";

const PAGE_SIZE = 20;

export function taskLabel(task: string): string {
  const key = `jobTask.${task}`;
  return hasMessage(key) ? t(key) : task;
}

function argumentsText(args: Record<string, unknown>): string {
  const entries = Object.entries(args);
  return entries.length === 0 ? "" : entries.map(([k, v]) => `${k}: ${String(v)}`).join(", ");
}

function Row({ job, canRetry }: { job: FailedJob; canRetry: boolean }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const retry = useMutation({
    mutationFn: () => call(jobsFailedRetry({ path: { job_id: job.id } })),
    onSuccess: () => {
      toast(t("jobsRetried"));
      void queryClient.invalidateQueries({ queryKey: ["jobs", "failed"] });
    },
  });
  const extra = argumentsText(job.args);
  return (
    <tr data-testid={`job-${job.id}`}>
      <td>
        <strong>{taskLabel(job.task)}</strong>
        <div className="muted">
          <code>{job.task}</code>
          {extra ? ` · ${extra}` : ""}
        </div>
      </td>
      <td>{job.module}</td>
      <td>
        <RelativeTime value={job.finished_at ?? job.created_at} />
      </td>
      <td>{t("jobsAttempts", { attempts: job.attempts, max: job.max_attempts })}</td>
      <td className="job-error">{job.last_error}</td>
      <td>
        {canRetry ? (
          <Button
            icon={RotateCcw}
            onClick={() => retry.mutate()}
            busy={retry.isPending}
            aria-label={t("jobsRetryNamed", { task: taskLabel(job.task) })}
          >
            {t("jobsRetry")}
          </Button>
        ) : null}
        {retry.error ? <ErrorBanner error={retry.error} /> : null}
      </td>
    </tr>
  );
}

export function JobsPage() {
  const { me } = useSession();
  const [page, setPage] = useQueryPage();
  const list = useQuery({
    queryKey: ["jobs", "failed", { page }],
    queryFn: () => call(jobsFailedList({ query: { page, page_size: PAGE_SIZE } })),
  });
  const rows = list.data?.results ?? [];
  const canRetry = can(me, "jobs.failed.retry");
  return (
    <Page title={t("jobsTitle")} description={t("jobsDescription")}>
      <ErrorBanner error={list.error} />
      <SectionCard flush>
        {!list.isPending && rows.length === 0 && !list.error ? (
          <EmptyState icon={CircleCheck} title={t("jobsEmptyTitle")} body={t("jobsEmptyBody")} />
        ) : (
          <TableWrap label={t("jobsTable")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">{t("jobsColTask")}</th>
                  <th scope="col">{t("jobsColModule")}</th>
                  <th scope="col">{t("jobsColFailed")}</th>
                  <th scope="col">{t("jobsColAttempts")}</th>
                  <th scope="col">{t("jobsColError")}</th>
                  <th scope="col">
                    <span className="sr-only">{t("actions")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.isPending ? (
                  <SkeletonRows columns={6} />
                ) : (
                  rows.map((job) => <Row key={job.id} job={job} canRetry={canRetry} />)
                )}
              </tbody>
            </table>
          </TableWrap>
        )}
        {list.data && list.data.count > PAGE_SIZE ? (
          <Pager page={page} pageSize={PAGE_SIZE} count={list.data.count} onPage={setPage} />
        ) : null}
      </SectionCard>
    </Page>
  );
}
