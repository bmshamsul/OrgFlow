import {
  rolesCreate,
  rolesDeactivate,
  rolesDelete,
  rolesGet,
  rolesList,
  rolesReactivate,
  rolesUpdate,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CircleAlert,
  Ellipsis,
  Lock,
  Plus,
  Power,
  PowerOff,
  Save,
  ShieldCheck,
  Trash2,
  Users,
} from "lucide-react";
import { useId, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";

import {
  PEOPLE_ACTIONS,
  REACHES,
  SECTIONS,
  TEMPLATES,
  fromGrants,
  modelFromTemplate,
  summarize,
  toGrants,
  type AccessModel,
  type Reach,
} from "../access";
import { ApiError, call } from "../api";
import { loadAllPermissions } from "../data";
import { ConfirmDialog } from "../components/Dialog";
import { Menu, MenuItem } from "../components/Menu";
import { useToast } from "../components/Toast";
import {
  ActivePill,
  Button,
  ButtonLink,
  Checkbox,
  Chip,
  EmptyState,
  ErrorBanner,
  Loading,
  Notice,
  Page,
  SectionCard,
  TextField,
  fieldError,
} from "../components/ui";
import { OWNER_KEY, can, isOwner } from "../permissions";
import { useSession } from "../session";
import { t, type MessageKey } from "../strings";
import { NotFound } from "./Status";

export function RoleList() {
  const { me } = useSession();
  const roles = useQuery({
    queryKey: ["roles"],
    queryFn: () => call(rolesList({ query: { page_size: 100 } })),
  });
  const rows = roles.data?.results ?? [];
  return (
    <Page
      title={t("roles")}
      description={t("rolesDescription")}
      actions={
        can(me, "accounts.role.manage") ? (
          <ButtonLink kind="primary" icon={Plus} to="/roles/new">
            {t("newRole")}
          </ButtonLink>
        ) : undefined
      }
    >
      <ErrorBanner error={roles.error} />
      {roles.isPending ? <Loading /> : null}
      {!roles.isPending && rows.length === 0 ? (
        <SectionCard>
          <EmptyState icon={ShieldCheck} title={t("noResults")} body={t("rolesEmpty")} />
        </SectionCard>
      ) : null}
      <ul className="level-grid">
        {rows.map((r) => (
          <li key={r.id}>
            <Link
              to={`/roles/${r.id}`}
              className={`level-card${r.system_key === OWNER_KEY ? " level-card-owner" : ""}`}
            >
              <span className="level-head">
                <span className="icon-circle icon-circle-small" aria-hidden="true">
                  <ShieldCheck size={14} />
                </span>
                <strong className="level-name">{r.name}</strong>
                {r.is_system ? (
                  <Chip icon={Lock} tone="primary">
                    {r.system_key === OWNER_KEY ? t("builtIn") : t("systemRoleShort")}
                  </Chip>
                ) : null}
                {!r.is_active ? <ActivePill active={false} /> : null}
              </span>
              <span className="level-description">
                {r.system_key === OWNER_KEY
                  ? t("ownerLevelTagline")
                  : r.description || <span className="muted">—</span>}
              </span>
              <span className="level-foot">
                <Users size={14} aria-hidden="true" />
                {r.active_holders === 0
                  ? t("nobodyYet")
                  : r.active_holders === 1
                    ? t("peopleWithThisOne")
                    : t("peopleWithThis", { count: r.active_holders })}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Page>
  );
}

const REACH_LABEL: Record<Reach, [MessageKey, MessageKey]> = {
  none: ["reachNone", "reachNoneHelp"],
  own: ["reachOwn", "reachOwnHelp"],
  reports: ["reachReports", "reachReportsHelp"],
  department: ["reachDepartment", "reachDepartmentHelp"],
  branch: ["reachBranch", "reachBranchHelp"],
  organization: ["reachOrganization", "reachOrganizationHelp"],
};

function ReachChoice({
  value,
  onChange,
  readOnly,
}: {
  value: Reach;
  onChange: (reach: Reach) => void;
  readOnly: boolean;
}) {
  const name = useId();
  return (
    <fieldset className="choice-group">
      <legend className="sr-only">{t("peopleQuestion")}</legend>
      {REACHES.map((reach) => (
        <label key={reach} className={`choice${value === reach ? " choice-on" : ""}`}>
          <input
            type="radio"
            name={name}
            value={reach}
            checked={value === reach}
            disabled={readOnly}
            onChange={() => onChange(reach)}
          />
          <span className="choice-text">
            <span className="choice-title">{t(REACH_LABEL[reach][0])}</span>
            <span className="choice-help">{t(REACH_LABEL[reach][1])}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

export function RoleEditor() {
  const { id } = useParams();
  const creating = !id;
  const navigate = useNavigate();
  const toast = useToast();
  const { me } = useSession();
  const queryClient = useQueryClient();
  const permissions = useQuery({
    queryKey: ["permissions"],
    queryFn: loadAllPermissions,
  });
  const role = useQuery({
    queryKey: ["role", id],
    queryFn: () => call(rolesGet({ path: { role_id: id ?? "" } })),
    enabled: !creating,
    retry: false,
  });
  const [template, setTemplate] = useState("blank");
  const [edits, setEdits] = useState<{
    name: string;
    description: string;
    model: AccessModel;
  } | null>(null);
  const [confirm, setConfirm] = useState<"deactivate" | "delete" | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);

  const stored = useMemo(() => (role.data ? fromGrants(role.data.grants) : null), [role.data]);
  const current = edits ?? {
    name: role.data?.name ?? "",
    description: role.data?.description ?? "",
    model: stored?.model ?? modelFromTemplate(template),
  };
  const { name, description, model } = current;
  const setModel = (next: AccessModel) => setEdits({ ...current, model: next });
  const toggle = (code: string, on: boolean) => {
    const rights = new Set(model.rights);
    if (on) rights.add(code);
    else rights.delete(code);
    setModel({ ...model, rights });
  };

  const permissionList = permissions.data ?? [];
  // A sensitive right can be given only by an Owner; taking one away is always allowed.
  const sensitiveCodes = new Set(permissionList.filter((p) => p.sensitive).map((p) => p.code));
  const lockedRight = (code: string) =>
    !isOwner(me) && sensitiveCodes.has(code) && !stored?.model.rights.has(code);
  const rightLabel = (code: string, label: MessageKey) =>
    lockedRight(code) ? `${t(label)} (${t("ownerOnlyGive")})` : t(label);
  const grants = toGrants(model, permissionList);
  const save = useMutation({
    mutationFn: () => {
      const body = { name, description, grants };
      return creating
        ? call(rolesCreate({ body }))
        : call(rolesUpdate({ path: { role_id: id ?? "" }, body }));
    },
    onSuccess: async (data) => {
      await queryClient.invalidateQueries({ queryKey: ["roles"] });
      queryClient.setQueryData(["role", data.id], data);
      setEdits(null);
      toast(creating ? t("roleCreated") : t("roleSaved"));
      if (creating) navigate(`/roles/${data.id}`);
    },
  });

  // A sensitive right (personal contact) can be given only by someone who may grant sensitive rights.
  const refusedSensitive =
    save.error instanceof ApiError &&
    (save.error.status === 403 || save.error.code === "FORBIDDEN") &&
    grants.some((g) => g.permission === "people.employee.view_personal");

  async function act(action: () => Promise<unknown>, message: string, after?: () => void) {
    setActionError(null);
    try {
      await action();
      await queryClient.invalidateQueries({ queryKey: ["roles"] });
      await queryClient.invalidateQueries({ queryKey: ["role", id] });
      toast(message);
      setConfirm(null);
      after?.();
    } catch (error) {
      setConfirm(null);
      setActionError(error);
    }
  }

  if (!creating && role.isPending) return <Loading />;
  if (role.error instanceof ApiError && role.error.status === 404) return <NotFound />;
  const system = Boolean(role.data?.is_system);
  if (role.data?.system_key === OWNER_KEY) {
    const holders = role.data.active_holders;
    return (
      <Page
        title={role.data.name}
        description={t("ownerLevelTagline")}
        back={{ to: "/roles", label: t("roles") }}
      >
        <Notice>
          <strong>{t("builtIn")}.</strong> {t("ownerLevelExplain")}
        </Notice>
        <div className="editor-layout">
          <div className="form-sections">
            <SectionCard title={t("ownerLevelHolders")}>
              <p>
                {holders === 0
                  ? t("nobodyYet")
                  : holders === 1
                    ? t("peopleWithThisOne")
                    : t("peopleWithThis", { count: holders })}
              </p>
              <p className="muted">{t("ownerLevelOnlyOwners")}</p>
            </SectionCard>
          </div>
          <aside className="summary-panel" aria-labelledby="summary-title">
            <h2 id="summary-title" className="card-title">
              {t("summaryTitle")}
            </h2>
            <p role="status" className="summary-text">
              {t("ownerLevelSummary")}
            </p>
          </aside>
        </div>
      </Page>
    );
  }
  const readOnly = system || !can(me, "accounts.role.manage");
  const noPeople = model.reach === "none";

  return (
    <Page
      title={creating ? t("newRole") : (role.data?.name ?? "")}
      description={creating ? t("newRoleDescription") : role.data?.description}
      back={{ to: "/roles", label: t("roles") }}
      actions={
        !creating && !readOnly ? (
          <Menu label={t("moreActions")} trigger={<Ellipsis size={18} aria-hidden="true" />}>
            {role.data?.is_active ? (
              <MenuItem icon={PowerOff} onSelect={() => setConfirm("deactivate")}>
                {t("deactivate")}
              </MenuItem>
            ) : (
              <MenuItem
                icon={Power}
                onSelect={() =>
                  void act(
                    () => call(rolesReactivate({ path: { role_id: id ?? "" } })),
                    t("roleReactivated"),
                  )
                }
              >
                {t("reactivate")}
              </MenuItem>
            )}
            <MenuItem icon={Trash2} danger onSelect={() => setConfirm("delete")}>
              {t("delete")}
            </MenuItem>
          </Menu>
        ) : undefined
      }
    >
      {system ? (
        <Notice>
          <strong>{t("builtIn")}.</strong> {t("builtInExplain")}
        </Notice>
      ) : !creating && readOnly ? (
        <Notice>{t("readOnlyAccess")}</Notice>
      ) : null}
      {stored?.aligned && !readOnly ? <Notice>{t("alignedNotice")}</Notice> : null}
      {refusedSensitive ? (
        <div role="alert" className="banner banner-error">
          <CircleAlert size={18} aria-hidden="true" />
          <span>{t("sensitiveGrantRefused")}</span>
        </div>
      ) : (
        <ErrorBanner error={actionError ?? save.error ?? permissions.error} />
      )}
      <form
        noValidate
        className="editor-layout"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <div className="form-sections">
          {creating ? (
            <SectionCard
              title={t("accessLevelTemplate")}
              description={t("accessLevelTemplateHelp")}
            >
              <fieldset className="template-grid">
                <legend className="sr-only">{t("accessLevelTemplate")}</legend>
                {TEMPLATES.map((tpl) => (
                  <label
                    key={tpl.key}
                    className={`template${template === tpl.key ? " template-on" : ""}`}
                  >
                    <input
                      type="radio"
                      name="template"
                      value={tpl.key}
                      checked={template === tpl.key}
                      onChange={() => {
                        setTemplate(tpl.key);
                        setEdits({ ...current, model: modelFromTemplate(tpl.key) });
                      }}
                    />
                    <span className="template-title">{t(tpl.title)}</span>
                    <span className="template-help">{t(tpl.help)}</span>
                  </label>
                ))}
              </fieldset>
            </SectionCard>
          ) : null}
          <SectionCard title={t("roleDetails")}>
            <div className="form-grid">
              <TextField
                label={t("accessLevelName")}
                value={name}
                readOnly={readOnly}
                placeholder={t("accessLevelNameHint")}
                onChange={(e) => setEdits({ ...current, name: e.target.value })}
                error={fieldError(save.error, "name")}
              />
              <TextField
                label={t("accessLevelDescription")}
                value={description}
                readOnly={readOnly}
                onChange={(e) => setEdits({ ...current, description: e.target.value })}
              />
            </div>
          </SectionCard>
          <SectionCard title={t("peopleQuestion")} description={t("peopleQuestionHelp")}>
            <ReachChoice
              value={model.reach}
              readOnly={readOnly}
              onChange={(reach) => setModel({ ...model, reach })}
            />
            <fieldset className="check-group">
              <legend className="check-legend">{t("peopleActions")}</legend>
              <div className="check-grid">
                {PEOPLE_ACTIONS.map((action) => (
                  <Checkbox
                    key={action.code}
                    label={rightLabel(action.code, action.label)}
                    checked={!noPeople && model.rights.has(action.code)}
                    disabled={readOnly || noPeople || lockedRight(action.code)}
                    onChange={(e) => toggle(action.code, e.target.checked)}
                  />
                ))}
              </div>
            </fieldset>
          </SectionCard>
          {SECTIONS.map((section) => (
            <SectionCard key={section.key} title={t(section.title)} description={t(section.help)}>
              <div className="check-grid">
                {section.items.map((item) => (
                  <Checkbox
                    key={item.code}
                    label={rightLabel(item.code, item.label)}
                    checked={model.rights.has(item.code)}
                    disabled={readOnly || lockedRight(item.code)}
                    onChange={(e) => toggle(item.code, e.target.checked)}
                  />
                ))}
              </div>
            </SectionCard>
          ))}
          {system && role.data ? (
            <details className="technical">
              <summary>{t("technicalDetails")}</summary>
              <p className="muted">{t("technicalDetailsHelp")}</p>
              <ul>
                {role.data.grants.map((g) => (
                  <li key={g.permission}>
                    <code>{g.permission}</code> <span className="muted">{g.scope}</span>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          {!readOnly ? (
            <div className="save-bar">
              <Button
                kind="primary"
                type="submit"
                icon={creating ? Plus : Save}
                busy={save.isPending}
              >
                {creating ? t("createAccessLevel") : t("save")}
              </Button>
            </div>
          ) : null}
        </div>
        <aside className="summary-panel" aria-labelledby="summary-title">
          <h2 id="summary-title" className="card-title">
            {t("summaryTitle")}
          </h2>
          <p role="status" className="summary-text">
            {summarize(model)}
          </p>
          {model.kept.length > 0 ? (
            <p className="muted">{t("keptRights", { count: model.kept.length })}</p>
          ) : null}
        </aside>
      </form>
      <ConfirmDialog
        open={confirm === "deactivate"}
        title={t("deactivateRoleTitle", { name: role.data?.name ?? "" })}
        body={t("deactivateRoleBody")}
        confirmLabel={t("deactivate")}
        onCancel={() => setConfirm(null)}
        onConfirm={() =>
          void act(
            () => call(rolesDeactivate({ path: { role_id: id ?? "" } })),
            t("roleDeactivated"),
          )
        }
      />
      <ConfirmDialog
        open={confirm === "delete"}
        danger
        title={t("deleteRoleTitle", { name: role.data?.name ?? "" })}
        body={t("deleteRoleBody")}
        confirmLabel={t("delete")}
        onCancel={() => setConfirm(null)}
        onConfirm={() =>
          void act(
            () => call(rolesDelete({ path: { role_id: id ?? "" } })),
            t("roleDeleted"),
            () => navigate("/roles"),
          )
        }
      />
    </Page>
  );
}
