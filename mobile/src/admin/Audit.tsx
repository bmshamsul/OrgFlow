/** Audit log and login history (web Audit.tsx): readable sentences grouped by day, filters, and
 * "Load more" paging by cursor. */
import {
  auditEntriesList,
  loginEventsList,
  type AuditEntry,
  type LoginEvent,
} from "@orgflow/api-client";
import {
  ChevronDown,
  ChevronRight,
  Globe,
  History,
  ScrollText,
  ShieldAlert,
  Smartphone,
} from "lucide-react-native";
import { useMemo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { useSession } from "../SessionContext";
import { t, type MessageKey } from "../strings";
import { space, useTheme } from "../theme";
import {
  Button,
  Chip,
  EmptyState,
  ErrorText,
  FilterChip,
  Picker,
  Screen,
  SectionCard,
  SkeletonRows,
  StatusPill,
  SwitchRow,
  Txt,
} from "../ui";
import { relativeTime } from "../format";
import { call } from "./api";
import {
  actionLabel,
  auditSentence,
  dayKey,
  dayLabel,
  fieldChanges,
  formatDateTime,
  formatTime,
  humanize,
} from "./auditFormat";
import { idsIn, useAccountDirectory, useKnownNames } from "./directory";
import { useFeed } from "./paging";
import { can, moduleOn } from "./permissions";

const LIMIT = 50;

/** What can be filtered, in the words people use. Values are the server's entity types and action
 * codes (audit/actions.py); same list as the web. */
export const RECORD_TYPES: { value: string; label: MessageKey; actions: string[] }[] = [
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

function Entry({
  entry,
  sentence,
  names,
}: {
  entry: AuditEntry;
  sentence: string;
  names: Map<string, string>;
}) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const changes = fieldChanges(entry, names);
  const context = Object.entries(entry.context).filter(([, v]) => typeof v !== "object");
  const expandable = changes.length > 0 || context.length > 0;
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <Pressable
      accessibilityRole={expandable ? "button" : "text"}
      accessibilityLabel={`${sentence}, ${formatTime(entry.at)}`}
      accessibilityHint={expandable ? (open ? t("hideDetails") : t("showDetails")) : undefined}
      accessibilityState={expandable ? { expanded: open } : undefined}
      disabled={!expandable}
      onPress={() => setOpen((v) => !v)}
      android_ripple={{ color: theme.ripple }}
      testID={`audit-entry-${entry.id}`}
      style={styles.entry}
    >
      <View style={styles.entryMain}>
        <Txt variant="body">{sentence}</Txt>
        {entry.severity === "security" ? (
          <View style={styles.chipLine}>
            <Chip icon={ShieldAlert} label={t("security")} />
          </View>
        ) : null}
        {open ? (
          <View style={styles.details} testID={`audit-details-${entry.id}`}>
            {changes.map((c) => (
              <Txt key={c.field} variant="secondary" tone="secondary">
                {`${c.field}: ${c.before} → ${c.after}`}
              </Txt>
            ))}
            {changes.length === 0
              ? context.map(([key, value]) => (
                  <Txt key={key} variant="secondary" tone="secondary">
                    {`${key.replace(/_/g, " ")}: ${String(value)}`}
                  </Txt>
                ))
              : null}
          </View>
        ) : null}
      </View>
      <Txt variant="caption" tone="muted">
        {formatTime(entry.at)}
      </Txt>
      {expandable ? (
        <Chevron size={18} strokeWidth={1.75} color={theme.textMuted} />
      ) : (
        <View style={styles.chevronSpace} />
      )}
    </Pressable>
  );
}

export function AuditLog() {
  const { me } = useSession();
  const [action, setAction] = useState("");
  const [entityType, setEntityType] = useState("");
  const [securityOnly, setSecurityOnly] = useState(false);
  const [pick, setPick] = useState<"entity" | "action" | null>(null);
  const feed = useFeed<AuditEntry, string>(async (cursor) => {
    const result = await call(
      auditEntriesList({
        query: {
          limit: LIMIT,
          cursor: cursor || undefined,
          action: action || undefined,
          entity_type: entityType || undefined,
          severity: securityOnly ? "security" : undefined,
        },
      }),
    );
    return result.ok
      ? { ok: true, data: { rows: result.data.results, next: result.data.next } }
      : result;
  }, `${action}|${entityType}|${securityOnly}`);
  const actorIds = useMemo(
    () =>
      idsIn(
        feed.rows.map((e) => e.actor_user_id),
        true,
      ),
    [feed.rows],
  );
  const changedIds = useMemo(
    () =>
      idsIn(
        feed.rows.flatMap((e) =>
          Object.values(e.changes).flatMap((c) => {
            const v = (c ?? {}) as { old?: unknown; new?: unknown };
            return [v.old, v.new];
          }),
        ),
      ),
    [feed.rows],
  );
  const accounts = useAccountDirectory(can(me, "accounts.user.view"), actorIds);
  const names = useKnownNames(
    moduleOn(me, "people") && can(me, "people.employee.view"),
    changedIds,
  );
  const groups = useMemo(() => {
    const map = new Map<string, { label: string; items: AuditEntry[] }>();
    for (const entry of feed.rows) {
      const key = dayKey(entry.at);
      const group = map.get(key) ?? { label: dayLabel(entry.at), items: [] };
      group.items.push(entry);
      map.set(key, group);
    }
    return [...map.entries()];
  }, [feed.rows]);
  const actorName = (entry: AuditEntry) => {
    if (entry.actor_type === "system" || !entry.actor_user_id) return t("system");
    const user = accounts.data?.get(entry.actor_user_id);
    return user ? user.display_name || user.email : t("someUser");
  };
  const record = RECORD_TYPES.find((r) => r.value === entityType);
  return (
    <Screen testID="audit">
      <Txt variant="secondary" tone="secondary">
        {t("auditDescription")}
      </Txt>
      <View style={styles.filters} accessibilityRole="search">
        <FilterChip
          label={t("entity")}
          value={record ? t(record.label) : null}
          onPress={() => setPick("entity")}
          testID="audit-filter-entity"
        />
        {record ? (
          <FilterChip
            label={t("action")}
            value={action ? actionLabel(action) : null}
            onPress={() => setPick("action")}
            testID="audit-filter-action"
          />
        ) : null}
      </View>
      <SwitchRow
        label={t("securityOnly")}
        value={securityOnly}
        onChange={setSecurityOnly}
        testID="audit-security-only"
      />
      {feed.loading ? (
        <SkeletonRows count={4} />
      ) : feed.failed ? (
        <View style={styles.stack}>
          <ErrorText testID="audit-error">{t("loadFailed")}</ErrorText>
          <Button label={t("retry")} kind="outlined" onPress={feed.reload} />
        </View>
      ) : feed.rows.length === 0 ? (
        <EmptyState
          icon={ScrollText}
          title={t("noResults")}
          body={t("auditEmpty")}
          testID="audit-empty"
        />
      ) : (
        groups.map(([key, group]) => (
          <SectionCard key={key} title={group.label} padded={false} testID={`audit-day-${key}`}>
            {group.items.map((entry) => (
              <Entry
                key={entry.id}
                entry={entry}
                names={names}
                sentence={auditSentence(entry, actorName(entry), names)}
              />
            ))}
          </SectionCard>
        ))
      )}
      {feed.hasMore ? (
        <Button
          label={t("loadMore")}
          kind="outlined"
          busy={feed.loadingMore}
          onPress={feed.more}
          testID="audit-load-more"
        />
      ) : null}

      <Picker
        visible={pick === "entity"}
        title={t("entity")}
        options={RECORD_TYPES.map((r) => ({ key: r.value, label: t(r.label) }))}
        selected={entityType || null}
        clearLabel={t("auditAnyRecord")}
        onClose={() => setPick(null)}
        onSelect={(key) => {
          setEntityType(key ?? "");
          setAction("");
          setPick(null);
        }}
        testID="picker-audit-entity"
      />
      <Picker
        visible={pick === "action"}
        title={t("action")}
        options={(record?.actions ?? []).map((code) => ({ key: code, label: actionLabel(code) }))}
        selected={action || null}
        clearLabel={t("auditAnyActivity")}
        onClose={() => setPick(null)}
        onSelect={(key) => {
          setAction(key ?? "");
          setPick(null);
        }}
        testID="picker-audit-action"
      />
    </Screen>
  );
}

const OUTCOMES = ["success", "failure", "throttled", "logout", "password_reset"];
const OUTCOME_TONE: Record<string, "success" | "neutral" | "warning"> = {
  success: "success",
  failure: "warning",
  throttled: "warning",
  logout: "neutral",
  password_reset: "neutral",
};

function LoginRow({ event: e, account }: { event: LoginEvent; account: string }) {
  const theme = useTheme();
  const Icon = e.channel === "mobile" ? Smartphone : Globe;
  const channel = e.channel === "mobile" ? t("channelMobile") : t("channelWeb");
  return (
    <View
      style={styles.login}
      accessible
      accessibilityLabel={[
        account,
        humanize(e.outcome),
        e.reason ? humanize(e.reason) : "",
        channel,
        e.ip ?? "",
      ]
        .filter(Boolean)
        .join(", ")}
      testID={`login-event-${e.id}`}
    >
      <View style={styles.loginHead}>
        <Txt variant="cardTitle" style={styles.grow} numberOfLines={1}>
          {account}
        </Txt>
        <StatusPill label={humanize(e.outcome)} tone={OUTCOME_TONE[e.outcome] ?? "neutral"} />
      </View>
      {e.reason ? (
        <Txt variant="secondary" tone="secondary">
          {humanize(e.reason)}
        </Txt>
      ) : null}
      <View style={styles.loginHead}>
        <Icon size={14} strokeWidth={1.75} color={theme.textMuted} />
        <Txt variant="caption" tone="muted" style={styles.grow}>
          {[channel, e.ip].filter(Boolean).join(" · ")}
        </Txt>
        <Txt variant="caption" tone="muted" accessibilityLabel={formatDateTime(e.at)}>
          {relativeTime(e.at)}
        </Txt>
      </View>
    </View>
  );
}

export function LoginHistory() {
  const { me } = useSession();
  const [outcome, setOutcome] = useState("");
  const [open, setOpen] = useState(false);
  const feed = useFeed<LoginEvent, string>(async (cursor) => {
    const result = await call(
      loginEventsList({
        query: { limit: LIMIT, cursor: cursor || undefined, outcome: outcome || undefined },
      }),
    );
    return result.ok
      ? { ok: true, data: { rows: result.data.results, next: result.data.next } }
      : result;
  }, outcome);
  const loginIds = useMemo(
    () =>
      idsIn(
        feed.rows.map((e) => e.user_id),
        true,
      ),
    [feed.rows],
  );
  const accounts = useAccountDirectory(can(me, "accounts.user.view"), loginIds);
  return (
    <Screen testID="logins">
      <Txt variant="secondary" tone="secondary">
        {t("loginHistoryDescription")}
      </Txt>
      <View style={styles.filters} accessibilityRole="search">
        <FilterChip
          label={t("outcome")}
          value={outcome ? humanize(outcome) : null}
          onPress={() => setOpen(true)}
          testID="login-filter-outcome"
        />
      </View>
      {feed.loading ? (
        <SkeletonRows count={4} />
      ) : feed.failed ? (
        <View style={styles.stack}>
          <ErrorText testID="logins-error">{t("loadFailed")}</ErrorText>
          <Button label={t("retry")} kind="outlined" onPress={feed.reload} />
        </View>
      ) : feed.rows.length === 0 ? (
        <EmptyState
          icon={History}
          title={t("noResults")}
          body={t("loginHistoryEmpty")}
          testID="logins-empty"
        />
      ) : (
        <SectionCard padded={false}>
          {feed.rows.map((e) => {
            const user = e.user_id ? accounts.data?.get(e.user_id) : undefined;
            const account = user
              ? user.display_name || user.email
              : e.user_id
                ? t("someUser")
                : "—";
            return <LoginRow key={e.id} event={e} account={account} />;
          })}
        </SectionCard>
      )}
      {feed.hasMore ? (
        <Button
          label={t("loadMore")}
          kind="outlined"
          busy={feed.loadingMore}
          onPress={feed.more}
          testID="logins-load-more"
        />
      ) : null}
      <Picker
        visible={open}
        title={t("outcome")}
        options={OUTCOMES.map((o) => ({ key: o, label: humanize(o) }))}
        selected={outcome || null}
        clearLabel={t("allOutcomes")}
        onClose={() => setOpen(false)}
        onSelect={(key) => {
          setOutcome(key ?? "");
          setOpen(false);
        }}
        testID="picker-login-outcome"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.md },
  grow: { flex: 1 },
  filters: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  entry: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    minHeight: 48,
  },
  entryMain: { flex: 1, gap: space.xs },
  chipLine: { flexDirection: "row" },
  details: { gap: 2, paddingTop: space.xs },
  chevronSpace: { width: 18 },
  login: { gap: space.xs, paddingHorizontal: space.lg, paddingVertical: space.md },
  loginHead: { flexDirection: "row", alignItems: "center", gap: space.sm },
});
