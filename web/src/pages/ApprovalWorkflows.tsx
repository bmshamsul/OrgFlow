import {
  approvalWorkflowsList,
  approvalWorkflowsPut,
  type ApprovalWorkflow,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Plus, Trash2, Workflow, X } from "lucide-react";
import { useState } from "react";

import { ApiError, call } from "../api";
import { Combobox } from "../components/Combobox";
import { useToast } from "../components/Toast";
import {
  Button,
  EmptyState,
  ErrorBanner,
  Loading,
  Notice,
  Page,
  SectionCard,
  SelectField,
  TextField,
} from "../components/ui";
import { useAccountDirectory, useRoles } from "../data";
import { as, useApprovalsAvailable } from "../leaveData";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { subjectLabel } from "./Approvals";
import { NotFound } from "./Status";

const MAX_LEVELS = 5;
type Rule = "line_manager" | "department_head" | "branch_head" | "user" | "role";
const RULES: Rule[] = ["line_manager", "department_head", "branch_head", "user", "role"];

type WhenUnavailable = "pass_up" | "wait";
type Draft = {
  id: number;
  rule: Rule;
  param: string;
  label: string;
  name: string;
  when: WhenUnavailable;
};
type StoredLevel = {
  approver_rule: Rule;
  rule_param: string;
  rule_label?: string;
  name: string;
  when_unavailable?: WhenUnavailable;
};

let nextId = 1;
const fromWorkflow = (workflow: ApprovalWorkflow): Draft[] =>
  as<StoredLevel[]>(workflow.levels).map((level) => ({
    id: nextId++,
    rule: level.approver_rule,
    param: level.rule_param,
    label: level.rule_label ?? "",
    name: level.name,
    when: level.when_unavailable ?? "pass_up",
  }));

type Choice = { value: string; label: string; keywords?: string };
type NoticeRole = { id: string; name: string; holders?: number };

function WorkflowCard({
  workflow,
  people,
  roles,
}: {
  workflow: ApprovalWorkflow;
  people: Choice[] | null;
  roles: Choice[] | null;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [levels, setLevels] = useState<Draft[]>(() => fromWorkflow(workflow));
  const [noticeRoles, setNoticeRoles] = useState<NoticeRole[]>(() =>
    as<NoticeRole[]>(workflow.notice_only_roles ?? []),
  );
  const [dirty, setDirty] = useState(false);
  const change = (next: Draft[]) => {
    setLevels(next);
    setDirty(true);
  };
  const changeNotice = (next: NoticeRole[]) => {
    setNoticeRoles(next);
    setDirty(true);
  };
  const patch = (id: number, values: Partial<Draft>) =>
    change(levels.map((level) => (level.id === id ? { ...level, ...values } : level)));
  const move = (index: number, by: number) => {
    const next = [...levels];
    const [item] = next.splice(index, 1);
    if (item) next.splice(index + by, 0, item);
    change(next);
  };
  const save = useMutation({
    mutationFn: () =>
      call(
        approvalWorkflowsPut({
          path: { key: workflow.key },
          body: {
            name: workflow.name,
            is_active: workflow.is_active,
            notice_only_role_ids: noticeRoles.map((role) => role.id),
            levels: levels.map((level) => ({
              approver_rule: level.rule,
              rule_param: level.rule === "user" || level.rule === "role" ? level.param : "",
              name: level.name.trim(),
              when_unavailable: level.when,
            })),
          },
        }),
      ),
    onSuccess: (saved) => {
      setLevels(fromWorkflow(saved));
      setNoticeRoles(as<NoticeRole[]>(saved.notice_only_roles ?? []));
      setDirty(false);
      toast(t("workflowSaved"));
      void queryClient.invalidateQueries({ queryKey: ["approvals", "workflows"] });
    },
  });
  const errors = save.error instanceof ApiError ? save.error.fieldErrors() : {};
  const choices = RULES.filter(
    (rule) =>
      (rule !== "user" || people !== null || levels.some((l) => l.rule === "user")) &&
      (rule !== "role" || roles !== null || levels.some((l) => l.rule === "role")),
  );
  const invalid = levels.some((l) => (l.rule === "user" || l.rule === "role") && !l.param);

  return (
    <SectionCard title={subjectLabel(workflow.subject_type)} description={t("workflowDescription")}>
      {workflow.is_default && !dirty ? <Notice>{t("workflowIsDefault")}</Notice> : null}
      <p className="muted">{t("whenUnavailableHelp")}</p>
      <ol className="level-list" aria-label={t("approvalLevels")}>
        {levels.map((level, index) => {
          const n = index + 1;
          const options = (level.rule === "user" ? people : roles) ?? [];
          return (
            <li key={level.id} className="level-row" aria-label={t("levelNumber", { level: n })}>
              <h3 className="level-title">{t("levelNumber", { level: n })}</h3>
              <div className="level-fields">
                <SelectField
                  label={t("whoApproves", { level: n })}
                  value={level.rule}
                  onChange={(event) =>
                    patch(level.id, { rule: event.target.value as Rule, param: "", label: "" })
                  }
                  options={choices.map((rule) => ({ value: rule, label: t(`rule.${rule}`) }))}
                />
                {level.rule === "user" || level.rule === "role" ? (
                  <Combobox
                    label={
                      level.rule === "user"
                        ? t("specificPerson", { level: n })
                        : t("accessLevel", { level: n })
                    }
                    options={options}
                    value={level.param}
                    selected={
                      level.param && level.label ? { value: level.param, label: level.label } : null
                    }
                    onChange={(value) =>
                      patch(level.id, {
                        param: value,
                        label: options.find((o) => o.value === value)?.label ?? "",
                      })
                    }
                    placeholder={t("choose")}
                    error={errors[`levels[${index}].rule_param`]}
                  />
                ) : null}
                <TextField
                  label={t("levelName", { level: n })}
                  value={level.name}
                  maxLength={100}
                  placeholder={t("levelNumber", { level: n })}
                  onChange={(event) => patch(level.id, { name: event.target.value })}
                  error={errors[`levels[${index}].name`]}
                />
                <SelectField
                  label={t("whenUnavailable", { level: n })}
                  value={level.when}
                  onChange={(event) =>
                    patch(level.id, { when: event.target.value as WhenUnavailable })
                  }
                  options={(["pass_up", "wait"] as const).map((value) => ({
                    value,
                    label: t(`whenUnavailable.${value}`),
                  }))}
                  error={errors[`levels[${index}].when_unavailable`]}
                />
              </div>
              <div className="level-actions">
                <Button
                  icon={ArrowUp}
                  aria-label={t("moveUp", { level: n })}
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                />
                <Button
                  icon={ArrowDown}
                  aria-label={t("moveDown", { level: n })}
                  disabled={index === levels.length - 1}
                  onClick={() => move(index, 1)}
                />
                <Button
                  icon={Trash2}
                  aria-label={t("removeLevel", { level: n })}
                  disabled={levels.length === 1}
                  onClick={() => change(levels.filter((l) => l.id !== level.id))}
                />
              </div>
            </li>
          );
        })}
      </ol>
      <section className="notice-roles" aria-labelledby={`notice-${workflow.key}`}>
        <h3 id={`notice-${workflow.key}`} className="notice-roles-title">
          {t("noticeOnlyTitle")}
        </h3>
        <p className="muted">{t("noticeOnlyBody")}</p>
        <ul className="chip-list" aria-label={t("noticeOnlyRoles")}>
          {noticeRoles.length === 0 ? <li className="muted">{t("noticeOnlyNone")}</li> : null}
          {noticeRoles.map((role) => (
            <li key={role.id} className="chip chip-quiet chip-removable">
              {role.name}
              {role.holders !== undefined ? (
                <span className="muted"> · {t("noticeOnlyHolders", { count: role.holders })}</span>
              ) : null}
              <button
                type="button"
                className="chip-remove"
                aria-label={t("noticeOnlyRemove", { name: role.name })}
                onClick={() => changeNotice(noticeRoles.filter((r) => r.id !== role.id))}
              >
                <X size={14} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
        {roles !== null ? (
          <Combobox
            label={t("noticeOnlyAdd")}
            options={roles.filter((r) => !noticeRoles.some((n) => n.id === r.value))}
            value=""
            onChange={(value) => {
              const found = roles.find((r) => r.value === value);
              if (found) changeNotice([...noticeRoles, { id: found.value, name: found.label }]);
            }}
            placeholder={t("choose")}
            error={errors["notice_only_role_ids"]}
          />
        ) : null}
      </section>
      <ErrorBanner error={save.error} />
      <div className="form-actions">
        <Button
          icon={Plus}
          disabled={levels.length >= MAX_LEVELS}
          onClick={() =>
            change([
              ...levels,
              {
                id: nextId++,
                rule: "line_manager",
                param: "",
                label: "",
                name: "",
                when: "pass_up",
              },
            ])
          }
        >
          {t("addLevel")}
        </Button>
        <Button
          kind="primary"
          busy={save.isPending}
          disabled={!dirty || invalid || levels.length === 0}
          onClick={() => save.mutate()}
        >
          {t("saveWorkflow")}
        </Button>
      </div>
    </SectionCard>
  );
}

export function ApprovalWorkflowsPage() {
  const { me } = useSession();
  const available = useApprovalsAvailable();
  const list = useQuery({
    enabled: available,
    queryKey: ["approvals", "workflows"],
    queryFn: () => call(approvalWorkflowsList()),
  });
  const mayPickUsers = can(me, "accounts.user.view");
  const mayPickRoles = can(me, "accounts.role.view");
  const users = useAccountDirectory(mayPickUsers);
  const roles = useRoles(mayPickRoles);
  if (!available) return <NotFound />;
  // You cannot name yourself, and the Administrator access level cannot approve (it is not a data
  // viewer); the server refuses both, so they are not offered.
  const people = mayPickUsers
    ? [...(users.data?.values() ?? [])]
        .filter((u) => u.is_active && u.id !== me?.user.id)
        .map((u) => ({ value: u.id, label: u.display_name || u.email, keywords: u.email }))
    : null;
  const accessLevels = mayPickRoles
    ? (roles.data ?? [])
        .filter((r) => r.is_active && !r.is_system)
        .map((r) => ({ value: r.id, label: r.name }))
    : null;
  return (
    <Page title={t("approvalWorkflows")} description={t("approvalWorkflowsDescription")}>
      <ErrorBanner error={list.error} />
      {list.isPending ? (
        <Loading />
      ) : (list.data ?? []).length === 0 ? (
        <SectionCard>
          <EmptyState icon={Workflow} title={t("noWorkflows")} body={t("noWorkflowsBody")} />
        </SectionCard>
      ) : (
        (list.data ?? []).map((workflow) => (
          <WorkflowCard
            key={`${workflow.key}-${workflow.updated_at ?? "default"}`}
            workflow={workflow}
            people={people}
            roles={accessLevels}
          />
        ))
      )}
    </Page>
  );
}
