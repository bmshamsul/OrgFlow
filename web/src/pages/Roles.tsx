import {
  permissionsList,
  rolesCreate,
  rolesDeactivate,
  rolesDelete,
  rolesGet,
  rolesList,
  rolesReactivate,
  rolesUpdate,
  type Grant,
  type Permission,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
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
import { useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { ApiError, call } from "../api";
import { ConfirmDialog } from "../components/Dialog";
import { EffectiveAccess } from "../components/EffectiveAccess";
import { Menu, MenuItem } from "../components/Menu";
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
  SkeletonRows,
  TableWrap,
  TextField,
  fieldError,
} from "../components/ui";
import { moduleLabel, permissionTitle } from "../format";
import { can } from "../permissions";
import { useSession } from "../session";
import { hasMessage, t } from "../strings";
import { NotFound } from "./Status";

const SCOPES = ["own", "reports", "department", "branch", "organization"];
const scopeLabel = (scope: string) => {
  const key = `scope.${scope}`;
  return hasMessage(key) ? t(key) : scope;
};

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
      <SectionCard flush>
        <TableWrap label={t("roles")}>
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">{t("role")}</th>
                <th scope="col">{t("description")}</th>
                <th scope="col">{t("holders")}</th>
                <th scope="col">{t("status")}</th>
              </tr>
            </thead>
            <tbody>
              {roles.isPending ? <SkeletonRows columns={4} /> : null}
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    <span className="role-name">
                      <ShieldCheck size={16} aria-hidden="true" />
                      <Link to={`/roles/${r.id}`}>
                        <strong>{r.name}</strong>
                      </Link>
                    </span>
                    {r.is_system ? (
                      <Chip icon={Lock} tone="primary">
                        {t("systemRoleShort")}
                      </Chip>
                    ) : null}
                  </td>
                  <td className="cell-wrap">{r.description || <span className="muted">—</span>}</td>
                  <td>
                    <span className="inline-icon-text">
                      <Users size={16} aria-hidden="true" />
                      {r.active_holders}
                    </span>
                  </td>
                  <td>
                    <ActivePill active={r.is_active} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!roles.isPending && rows.length === 0 ? (
            <EmptyState icon={ShieldCheck} title={t("noResults")} body={t("rolesEmpty")} />
          ) : null}
        </TableWrap>
      </SectionCard>
      {can(me, "accounts.role.view") ? <EffectiveAccess /> : null}
    </Page>
  );
}

/** Permission editor: one row per permission, one scope per permission (the strongest scope wins
 * anyway, authorization-model.md 4). Organization-only permissions (the server rejects narrower grants) offer only that scope. */
function GrantEditor({
  permissions,
  grants,
  onChange,
  readOnly,
}: {
  permissions: Permission[];
  grants: Grant[];
  onChange: (grants: Grant[]) => void;
  readOnly: boolean;
}) {
  const scopeOf = new Map(grants.map((g) => [g.permission, g.scope]));
  const byModule = new Map<string, Permission[]>();
  for (const p of permissions) byModule.set(p.module, [...(byModule.get(p.module) ?? []), p]);
  const set = (code: string, scope: string) =>
    onChange([
      ...grants.filter((g) => g.permission !== code),
      ...(scope ? [{ permission: code, scope }] : []),
    ]);
  return (
    <>
      {[...byModule.entries()].map(([module, rows]) => {
        const granted = rows.filter((p) => scopeOf.has(p.code)).length;
        return (
          <SectionCard
            key={module}
            title={moduleLabel(module)}
            actions={
              <span className="muted">{t("grantedCount", { granted, total: rows.length })}</span>
            }
          >
            <ul className="grant-list">
              {rows.map((p) => (
                <li key={p.code} className="grant-row">
                  <div className="grant-text">
                    <span className="grant-title">
                      {permissionTitle(p.description, p.code)}
                      {p.sensitive ? (
                        <Chip icon={Lock} tone="warning">
                          {t("sensitive")}
                        </Chip>
                      ) : null}
                    </span>
                    <code className="grant-code">{p.code}</code>
                  </div>
                  <select
                    className="filter-select"
                    aria-label={`Scope for ${p.code}`}
                    disabled={readOnly}
                    value={scopeOf.get(p.code) ?? ""}
                    onChange={(e) => set(p.code, e.target.value)}
                  >
                    <option value="">{t("notGranted")}</option>
                    {(p.organization_only ? ["organization"] : SCOPES).map((s) => (
                      <option key={s} value={s}>
                        {scopeLabel(s)}
                      </option>
                    ))}
                  </select>
                </li>
              ))}
            </ul>
          </SectionCard>
        );
      })}
    </>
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
    queryFn: () => call(permissionsList({ query: { page_size: 100 } })),
  });
  const role = useQuery({
    queryKey: ["role", id],
    queryFn: () => call(rolesGet({ path: { role_id: id ?? "" } })),
    enabled: !creating,
    retry: false,
  });
  const [edits, setEdits] = useState<{ name: string; description: string; grants: Grant[] } | null>(
    null,
  );
  const [confirm, setConfirm] = useState<"deactivate" | "delete" | null>(null);
  const current = edits ?? {
    name: role.data?.name ?? "",
    description: role.data?.description ?? "",
    grants: role.data?.grants ?? [],
  };
  const { name, description, grants } = current;
  const setName = (value: string) => setEdits({ ...current, name: value });
  const setDescription = (value: string) => setEdits({ ...current, description: value });
  const setGrants = (value: Grant[]) => setEdits({ ...current, grants: value });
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
  const [actionError, setActionError] = useState<unknown>(null);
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
  const readOnly = system || !can(me, "accounts.role.manage");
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
          {t("systemRole")}. {t("systemRoleHelp")}
        </Notice>
      ) : null}
      <ErrorBanner error={actionError ?? save.error ?? permissions.error} />
      <form
        noValidate
        className="form-sections"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <SectionCard title={t("roleDetails")}>
          <div className="form-grid">
            <TextField
              label={t("name")}
              value={name}
              readOnly={readOnly}
              onChange={(e) => setName(e.target.value)}
              error={fieldError(save.error, "name")}
            />
            <TextField
              label={t("description")}
              value={description}
              readOnly={readOnly}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
        </SectionCard>
        <h2 className="section-heading">{t("grants")}</h2>
        {permissions.data ? (
          <GrantEditor
            permissions={permissions.data.results}
            grants={grants}
            onChange={setGrants}
            readOnly={readOnly}
          />
        ) : (
          <Loading />
        )}
        {!readOnly ? (
          <div className="save-bar">
            <Button kind="primary" type="submit" icon={Save} busy={save.isPending}>
              {creating ? t("create") : t("save")}
            </Button>
          </div>
        ) : null}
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
