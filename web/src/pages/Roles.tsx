import {
  rolesCopy,
  rolesCreate,
  rolesDeactivate,
  rolesDelete,
  rolesGet,
  rolesList,
  rolesReactivate,
  rolesUpdate,
} from "@orgflow/api-client";
import type { Permission } from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CircleAlert,
  Copy,
  Ellipsis,
  Lock,
  Plus,
  Power,
  PowerOff,
  Save,
  ShieldCheck,
  Trash2,
  Users,
  Sparkles,
} from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";

import {
  TEMPLATES,
  fromGrants,
  modelFromTemplate,
  summarize,
  toGrants,
  type AccessModel,
} from "../access";
import { ApiError, call } from "../api";
import { loadAllPermissions } from "../data";
import { ConfirmDialog, Modal } from "../components/Dialog";
import { LevelHolders } from "../components/LevelHolders";
import { ReadyMadeLevels } from "../components/ReadyMadeLevels";
import { Tabs } from "../components/Tabs";
import { Menu, MenuItem } from "../components/Menu";
import { PermissionEditor } from "../components/PermissionEditor";
import { useToast } from "../components/Toast";
import {
  ActivePill,
  Button,
  ButtonLink,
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
import { t } from "../strings";
import { NotFound } from "./Status";

export function RoleList() {
  const { me } = useSession();
  const navigate = useNavigate();
  const [readyMade, setReadyMade] = useState(false);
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
          <>
            <Button icon={Sparkles} onClick={() => setReadyMade(true)}>
              {t("acxFromTemplate")}
            </Button>
            <ButtonLink kind="primary" icon={Plus} to="/roles/new">
              {t("newRole")}
            </ButtonLink>
          </>
        ) : undefined
      }
    >
      <ReadyMadeLevels
        open={readyMade}
        onClose={() => setReadyMade(false)}
        onCreated={(id) => navigate(`/roles/${id}`)}
      />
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
  const [copying, setCopying] = useState(false);
  const [copyName, setCopyName] = useState("");
  const [search, setSearch] = useSearchParams();
  const tab = search.get("tab") === "people" ? "people" : "rights";
  const copy = useMutation({
    mutationFn: () =>
      call(
        rolesCopy({
          path: { role_id: id ?? "" },
          body: { name: copyName.trim() || undefined },
        }),
      ),
    onSuccess: async (data) => {
      await queryClient.invalidateQueries({ queryKey: ["roles"] });
      setCopying(false);
      toast(t("acxCopied"));
      navigate(`/roles/${data.id}`);
    },
  });
  const [actionError, setActionError] = useState<unknown>(null);

  const stored = useMemo(() => (role.data ? fromGrants(role.data.grants) : null), [role.data]);
  const current = edits ?? {
    name: role.data?.name ?? "",
    description: role.data?.description ?? "",
    model: stored?.model ?? modelFromTemplate(template),
  };
  const { name, description, model } = current;
  const setModel = (next: AccessModel) => setEdits({ ...current, model: next });
  const permissionList = permissions.data ?? [];
  // A sensitive right can be given only by an Owner; taking one away is always allowed.
  const ownerOnlyRight = (p: Permission) => !isOwner(me) && p.sensitive;
  // A copy of a level with a sensitive right is Owner-only (the server answers OWNER_REQUIRED).
  const sensitiveCodes = new Set(permissionList.filter((p) => p.sensitive).map((p) => p.code));
  const mayCopy =
    isOwner(me) || !(role.data?.grants ?? []).some((g) => sensitiveCodes.has(g.permission));
  const grants = toGrants(model);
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
    (save.error.status === 403 ||
      save.error.code === "FORBIDDEN" ||
      save.error.code === "OWNER_REQUIRED") &&
    !isOwner(me) &&
    permissionList.some((p) => p.sensitive && model.grants[p.code] !== undefined);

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
            {holders > 0 && id ? <LevelHolders roleId={id} /> : null}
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

  const rightsForm = (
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
          <SectionCard title={t("accessLevelTemplate")} description={t("accessLevelTemplateHelp")}>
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
        <SectionCard title={t("permissionsQuestion")} description={t("permissionsQuestionHelp")}>
          <PermissionEditor
            permissions={permissionList}
            model={model}
            readOnly={readOnly}
            ownerOnly={ownerOnlyRight}
            stored={stored?.model ?? null}
            onChange={setModel}
          />
        </SectionCard>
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
          {summarize(model, permissionList)}
        </p>
        <p className="perm-note">{t("permTotal", { count: Object.keys(model.grants).length })}</p>
      </aside>
    </form>
  );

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
            {mayCopy ? (
              <MenuItem
                icon={Copy}
                onSelect={() => {
                  setCopyName(t("acxCopyDefault", { name: role.data?.name ?? "" }));
                  copy.reset();
                  setCopying(true);
                }}
              >
                {t("acxCopyLevel")}
              </MenuItem>
            ) : null}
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
      {stored && stored.merged > 0 && !readOnly ? (
        <Notice>{t("mergedNotice", { count: stored.merged })}</Notice>
      ) : null}
      {refusedSensitive ? (
        <div role="alert" className="banner banner-error">
          <CircleAlert size={18} aria-hidden="true" />
          <span>{t("sensitiveGrantRefused")}</span>
        </div>
      ) : (
        <ErrorBanner error={actionError ?? save.error ?? permissions.error} />
      )}
      {creating ? (
        rightsForm
      ) : (
        <Tabs
          label={t("acxPeopleTabs")}
          active={tab}
          onChange={(key) =>
            setSearch(key === "people" ? { tab: "people" } : {}, { replace: true })
          }
          tabs={[
            { key: "rights", label: t("acxTabRights"), panel: rightsForm },
            {
              key: "people",
              label: t("acxTabPeople"),
              panel: id ? <LevelHolders roleId={id} /> : null,
            },
          ]}
        />
      )}
      <Modal
        open={copying}
        title={t("acxCopyTitle", { name: role.data?.name ?? "" })}
        onClose={() => setCopying(false)}
      >
        <form
          noValidate
          className="form-stack"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            copy.mutate();
          }}
        >
          <p>{t("acxCopyBody")}</p>
          <TextField
            label={t("acxCopyName")}
            value={copyName}
            onChange={(e) => setCopyName(e.target.value)}
            error={fieldError(copy.error, "name")}
          />
          <ErrorBanner error={copy.error} />
          <div className="form-actions">
            <Button type="button" onClick={() => setCopying(false)}>
              {t("cancel")}
            </Button>
            <Button kind="primary" type="submit" icon={Copy} busy={copy.isPending}>
              {t("acxCopyAction")}
            </Button>
          </div>
        </form>
      </Modal>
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
