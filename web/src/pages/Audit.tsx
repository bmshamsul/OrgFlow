import { auditEntriesList, loginEventsList } from "@orgflow/api-client";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useState } from "react";

import { call } from "../api";
import { Button, Checkbox, ErrorBanner, Field, Loading, Page, Select } from "../components/ui";
import { t } from "../strings";

const LIMIT = 50;

export function AuditLog() {
  const [action, setAction] = useState("");
  const [entityType, setEntityType] = useState("");
  const [securityOnly, setSecurityOnly] = useState(false);
  const feed = useInfiniteQuery({
    queryKey: ["audit", { action, entityType, securityOnly }],
    queryFn: ({ pageParam }) =>
      call(
        auditEntriesList({
          query: {
            limit: LIMIT,
            cursor: pageParam || undefined,
            action: action || undefined,
            entity_type: entityType || undefined,
            severity: securityOnly ? "security" : undefined,
          },
        }),
      ),
    initialPageParam: "",
    getNextPageParam: (last) => last.next ?? undefined,
  });
  const rows = feed.data?.pages.flatMap((p) => p.results) ?? [];
  return (
    <Page title={t("auditLog")}>
      <div className="filters" role="search">
        <Field
          label={t("action")}
          value={action}
          onChange={(e) => setAction(e.target.value.trim())}
          placeholder="employee.update"
        />
        <Field
          label={t("entity")}
          value={entityType}
          onChange={(e) => setEntityType(e.target.value.trim())}
          placeholder="people.employee"
        />
        <Checkbox
          label={t("securityOnly")}
          checked={securityOnly}
          onChange={(e) => setSecurityOnly(e.target.checked)}
        />
      </div>
      <ErrorBanner error={feed.error} />
      {feed.isPending ? (
        <Loading />
      ) : (
        <table>
          <thead>
            <tr>
              <th>{t("at")}</th>
              <th>{t("actor")}</th>
              <th>{t("action")}</th>
              <th>{t("entity")}</th>
              <th>{t("changes")}</th>
              <th>{t("severity")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((e) => (
              <tr key={e.id}>
                <td>{new Date(e.at).toLocaleString()}</td>
                <td>{e.actor_user_id ?? t("system")}</td>
                <td>
                  <code>{e.action}</code>
                </td>
                <td>
                  {e.entity_type}
                  <div className="muted">{e.entity_id}</div>
                </td>
                <td>
                  <pre>
                    {JSON.stringify(Object.keys(e.changes).length ? e.changes : e.context, null, 1)}
                  </pre>
                </td>
                <td>
                  {e.severity === "security" ? (
                    <span className="badge badge-warn">security</span>
                  ) : (
                    "info"
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {feed.hasNextPage ? (
        <Button busy={feed.isFetchingNextPage} onClick={() => void feed.fetchNextPage()}>
          {t("loadMore")}
        </Button>
      ) : null}
    </Page>
  );
}

export function LoginHistory() {
  const [outcome, setOutcome] = useState("");
  const feed = useInfiniteQuery({
    queryKey: ["login-events", { outcome }],
    queryFn: ({ pageParam }) =>
      call(
        loginEventsList({
          query: { limit: LIMIT, cursor: pageParam || undefined, outcome: outcome || undefined },
        }),
      ),
    initialPageParam: "",
    getNextPageParam: (last) => last.next ?? undefined,
  });
  const rows = feed.data?.pages.flatMap((p) => p.results) ?? [];
  return (
    <Page title={t("loginHistory")}>
      <div className="filters" role="search">
        <Select
          label={t("outcome")}
          value={outcome}
          onChange={(e) => setOutcome(e.target.value)}
          options={[
            { value: "", label: t("all") },
            ...["success", "failure", "throttled", "logout", "password_reset"].map((o) => ({
              value: o,
              label: o,
            })),
          ]}
        />
      </div>
      <ErrorBanner error={feed.error} />
      {feed.isPending ? (
        <Loading />
      ) : (
        <table>
          <thead>
            <tr>
              <th>{t("at")}</th>
              <th>{t("users")}</th>
              <th>{t("outcome")}</th>
              <th>{t("reason")}</th>
              <th>{t("channel")}</th>
              <th>{t("ip")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((e) => (
              <tr key={e.id}>
                <td>{new Date(e.at).toLocaleString()}</td>
                <td>{e.user_id ?? "—"}</td>
                <td>{e.outcome}</td>
                <td>{e.reason}</td>
                <td>{e.channel}</td>
                <td>{e.ip ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {feed.hasNextPage ? (
        <Button busy={feed.isFetchingNextPage} onClick={() => void feed.fetchNextPage()}>
          {t("loadMore")}
        </Button>
      ) : null}
    </Page>
  );
}
