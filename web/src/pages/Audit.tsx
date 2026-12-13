import { auditEntriesList, loginEventsList, type AuditEntry } from "@orgflow/api-client";
import { useInfiniteQuery } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronRight,
  Globe,
  History,
  ScrollText,
  ShieldAlert,
  Smartphone,
} from "lucide-react";
import { useMemo, useState } from "react";

import { call } from "../api";
import { Avatar, PersonCell, SystemAvatar } from "../components/Avatar";
import {
  Button,
  Chip,
  EmptyState,
  ErrorBanner,
  FilterSelect,
  RelativeTime,
  SectionCard,
  SelectField,
  SkeletonRows,
  StatusPill,
  Switch,
  TableWrap,
  Page,
} from "../components/ui";
import { useAccountDirectory, useAllEmployees, useKnownNames } from "../data";
import {
  auditSentence,
  dayKey,
  dayLabel,
  fieldChanges,
  formatDateTime,
  formatTime,
  humanize,
} from "../format";
import { can, moduleOn } from "../permissions";
import { useSession } from "../session";
import { hasMessage, t, type MessageKey } from "../strings";

const LIMIT = 50;

function Entry({
  entry,
  actor,
  sentence,
  names,
}: {
  entry: AuditEntry;
  actor: string;
  sentence: string;
  names: Map<string, string>;
}) {
  const [open, setOpen] = useState(false);
  const changes = fieldChanges(entry, names);
  const context = Object.entries(entry.context).filter(([, v]) => typeof v !== "object");
  const expandable = changes.length > 0 || context.length > 0;
  const detailsId = `audit-${entry.id}`;
  return (
    <li className="feed-entry">
      {entry.actor_user_id ? (
        <Avatar name={actor} seed={entry.actor_user_id} size={32} />
      ) : (
        <SystemAvatar />
      )}
      <div className="feed-body">
        <p className="feed-sentence">
          {sentence}
          {entry.severity === "security" ? (
            <Chip icon={ShieldAlert} tone="warning">
              {t("security")}
            </Chip>
          ) : null}
        </p>
        {open ? (
          <ul className="feed-details" id={detailsId}>
            {changes.map((c) => (
              <li key={c.field}>
                <span className="feed-field">{c.field}</span>
                <span className="feed-before">{c.before}</span>
                <span aria-hidden="true">→</span>
                <span className="sr-only">{t("changedTo")}</span>
                <span className="feed-after">{c.after}</span>
              </li>
            ))}
            {changes.length === 0
              ? context.map(([key, value]) => (
                  <li key={key}>
                    <span className="feed-field">{key.replace(/_/g, " ")}</span>
                    <span className="feed-after">{String(value)}</span>
                  </li>
                ))
              : null}
          </ul>
        ) : null}
      </div>
      <time className="feed-time" dateTime={entry.at} title={formatDateTime(entry.at)}>
        {formatTime(entry.at)}
      </time>
      {expandable ? (
        <button
          type="button"
          className="feed-toggle"
          aria-expanded={open}
          aria-controls={open ? detailsId : undefined}
          aria-label={open ? t("hideDetails") : t("showDetails")}
          title={open ? t("hideDetails") : t("showDetails")}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? (
            <ChevronDown size={16} aria-hidden="true" />
          ) : (
            <ChevronRight size={16} aria-hidden="true" />
          )}
        </button>
      ) : (
        <span className="feed-toggle-space" aria-hidden="true" />
      )}
    </li>
  );
}

/** What can be filtered, in the words people use. Values are the server's entity types and
 * action codes (audit/actions.py). */
const RECORD_TYPES: { value: string; label: MessageKey; actions: string[] }[] = [
  {
    value: "people.employee",
    label: "auditType.employee",
    actions: [
      "employee.create",
      "employee.update",
      "employee.transfer",
      "employee.deactivate",
      "employee.reactivate",
    ],
  },
  {
    value: "organization.department",
    label: "auditType.department",
    actions: [
      "department.create",
      "department.update",
      "department.deactivate",
      "department.reactivate",
    ],
  },
  {
    value: "organization.branch",
    label: "auditType.branch",
    actions: ["branch.create", "branch.update", "branch.deactivate", "branch.reactivate"],
  },
  {
    value: "organization.organization",
    label: "auditType.organization",
    actions: ["organization.create", "organization.update"],
  },
  {
    value: "accounts.user",
    label: "auditType.user",
    actions: [
      "user.create",
      "user.update",
      "user.activate",
      "user.deactivate",
      "user.link_employee",
      "user.reset_password",
      "user.change_password",
      "user.reset_password_self",
      "session.revoke_all",
    ],
  },
  {
    value: "accounts.role",
    label: "auditType.role",
    actions: ["role.create", "role.update", "role.deactivate", "role.reactivate", "role.delete"],
  },
  {
    value: "accounts.userrole",
    label: "auditType.assignment",
    actions: [
      "role_assignment.add",
      "role_assignment.remove",
      "role_assignment_target.add",
      "role_assignment_target.remove",
    ],
  },
  {
    value: "modules.module",
    label: "auditType.module",
    actions: ["module.enable", "module.disable"],
  },
  {
    value: "modules.feature",
    label: "auditType.feature",
    actions: ["feature.enable", "feature.disable"],
  },
];

function actionLabel(code: string): string {
  const key = `audit.verb.${code}`;
  const verb = hasMessage(key) ? t(key) : code;
  return verb.charAt(0).toUpperCase() + verb.slice(1);
}

export function AuditLog() {
  const { me } = useSession();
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
  const accounts = useAccountDirectory(can(me, "accounts.user.view"));
  const people = useAllEmployees(moduleOn(me, "people") && can(me, "people.employee.view"));
  const names = useKnownNames(people.data?.rows);
  const rows = useMemo(() => feed.data?.pages.flatMap((p) => p.results) ?? [], [feed.data]);
  const groups = useMemo(() => {
    const map = new Map<string, { label: string; items: AuditEntry[] }>();
    for (const entry of rows) {
      const key = dayKey(entry.at);
      const group = map.get(key) ?? { label: dayLabel(entry.at), items: [] };
      group.items.push(entry);
      map.set(key, group);
    }
    return [...map.entries()];
  }, [rows]);
  const actorName = (entry: AuditEntry) => {
    if (entry.actor_type === "system" || !entry.actor_user_id) return t("system");
    const user = accounts.data?.get(entry.actor_user_id);
    return user ? user.display_name || user.email : t("someUser");
  };
  return (
    <Page title={t("auditLog")} description={t("auditDescription")}>
      <SectionCard flush>
        <div className="toolbar toolbar-fields" role="search">
          <SelectField
            label={t("entity")}
            value={entityType}
            onChange={(e) => {
              setEntityType(e.target.value);
              setAction("");
            }}
            options={[
              { value: "", label: t("auditAnyRecord") },
              ...RECORD_TYPES.map((r) => ({ value: r.value, label: t(r.label) })),
            ]}
          />
          <SelectField
            label={t("action")}
            value={action}
            disabled={!entityType}
            onChange={(e) => setAction(e.target.value)}
            options={[
              { value: "", label: t("auditAnyActivity") },
              ...(RECORD_TYPES.find((r) => r.value === entityType)?.actions ?? []).map((code) => ({
                value: code,
                label: actionLabel(code),
              })),
            ]}
          />
          <Switch
            label={t("securityOnly")}
            checked={securityOnly}
            onChange={(e) => setSecurityOnly(e.target.checked)}
          />
        </div>
        <ErrorBanner error={feed.error} />
        {feed.isPending ? (
          <div className="feed-loading" role="status">
            <span className="sr-only">{t("loading")}</span>
            <span className="skeleton skeleton-block" />
            <span className="skeleton skeleton-block" />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState icon={ScrollText} title={t("noResults")} body={t("auditEmpty")} />
        ) : (
          <div className="feed">
            {groups.map(([key, group]) => (
              <section key={key} aria-label={group.label}>
                <h2 className="feed-day">{group.label}</h2>
                <ul className="feed-list">
                  {group.items.map((entry) => {
                    const actor = actorName(entry);
                    return (
                      <Entry
                        key={entry.id}
                        entry={entry}
                        actor={actor}
                        names={names}
                        sentence={auditSentence(entry, actor, names)}
                      />
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        )}
        {feed.hasNextPage ? (
          <div className="load-more">
            <Button busy={feed.isFetchingNextPage} onClick={() => void feed.fetchNextPage()}>
              {t("loadMore")}
            </Button>
          </div>
        ) : null}
      </SectionCard>
    </Page>
  );
}

const OUTCOME_TONE: Record<string, "success" | "neutral" | "warning" | "danger"> = {
  success: "success",
  failure: "danger",
  throttled: "warning",
  logout: "neutral",
  password_reset: "neutral",
};

export function LoginHistory() {
  const { me } = useSession();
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
  const accounts = useAccountDirectory(can(me, "accounts.user.view"));
  const rows = feed.data?.pages.flatMap((p) => p.results) ?? [];
  return (
    <Page title={t("loginHistory")} description={t("loginHistoryDescription")}>
      <SectionCard flush>
        <div className="toolbar" role="search">
          <FilterSelect
            label={t("outcome")}
            value={outcome}
            onChange={(e) => setOutcome(e.target.value)}
            options={[
              { value: "", label: t("allOutcomes") },
              ...["success", "failure", "throttled", "logout", "password_reset"].map((o) => ({
                value: o,
                label: humanize(o),
              })),
            ]}
          />
        </div>
        <ErrorBanner error={feed.error} />
        <TableWrap label={t("loginHistory")}>
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">{t("at")}</th>
                <th scope="col">{t("accountLabel")}</th>
                <th scope="col">{t("outcome")}</th>
                <th scope="col">{t("reason")}</th>
                <th scope="col">{t("channel")}</th>
                <th scope="col">{t("ip")}</th>
              </tr>
            </thead>
            <tbody>
              {feed.isPending ? <SkeletonRows columns={6} /> : null}
              {rows.map((e) => {
                const user = e.user_id ? accounts.data?.get(e.user_id) : undefined;
                const Icon = e.channel === "mobile" ? Smartphone : Globe;
                return (
                  <tr key={e.id}>
                    <td className="nowrap">
                      <RelativeTime value={e.at} />
                    </td>
                    <td>
                      {user ? (
                        <PersonCell
                          name={user.display_name || user.email}
                          seed={user.id}
                          secondary={user.display_name ? user.email : undefined}
                        />
                      ) : (
                        <span className="muted">{e.user_id ? t("someUser") : "—"}</span>
                      )}
                    </td>
                    <td>
                      <StatusPill tone={OUTCOME_TONE[e.outcome] ?? "neutral"}>
                        {humanize(e.outcome)}
                      </StatusPill>
                    </td>
                    <td className="cell-wrap">
                      {e.reason ? humanize(e.reason) : <span className="muted">—</span>}
                    </td>
                    <td>
                      <span className="inline-icon-text">
                        <Icon size={16} aria-hidden="true" />
                        {e.channel === "mobile" ? t("channelMobile") : t("channelWeb")}
                      </span>
                    </td>
                    <td className="tabular">{e.ip ?? "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!feed.isPending && rows.length === 0 ? (
            <EmptyState icon={History} title={t("noResults")} body={t("loginHistoryEmpty")} />
          ) : null}
        </TableWrap>
        {feed.hasNextPage ? (
          <div className="load-more">
            <Button busy={feed.isFetchingNextPage} onClick={() => void feed.fetchNextPage()}>
              {t("loadMore")}
            </Button>
          </div>
        ) : null}
      </SectionCard>
    </Page>
  );
}
