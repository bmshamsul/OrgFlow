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
import { useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { ApiError, call } from "../api";
import { EffectiveAccess } from "../components/EffectiveAccess";
import { Button, ErrorBanner, Field, Loading, Notice, Page, fieldError } from "../components/ui";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { NotFound } from "./Status";

const SCOPES = ["own", "reports", "department", "branch", "organization"];

export function RoleList() {
  const { me } = useSession();
  const roles = useQuery({
    queryKey: ["roles"],
    queryFn: () => call(rolesList({ query: { page_size: 100 } })),
  });
  return (
    <Page
      title={t("roles")}
      actions={
        can(me, "accounts.role.manage") ? (
          <Link className="button button-primary" to="/roles/new">
            {t("newRole")}
          </Link>
        ) : undefined
      }
    >
      <ErrorBanner error={roles.error} />
      {roles.isPending ? (
        <Loading />
      ) : (
        <table>
          <thead>
            <tr>
              <th>{t("name")}</th>
              <th>{t("description")}</th>
              <th>{t("holders")}</th>
              <th>{t("status")}</th>
            </tr>
          </thead>
          <tbody>
            {roles.data?.results.map((r) => (
              <tr key={r.id}>
                <td>
                  <Link to={`/roles/${r.id}`}>{r.name}</Link>{" "}
                  {r.is_system ? <span className="badge">{t("systemRole")}</span> : null}
                </td>
                <td>{r.description}</td>
                <td>{r.active_holders}</td>
                <td>{r.is_active ? t("active") : t("inactive")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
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
    <table aria-label={t("grants")}>
      <thead>
        <tr>
          <th>{t("permission")}</th>
          <th>{t("description")}</th>
          <th>Scope</th>
        </tr>
      </thead>
      <tbody>
        {[...byModule.entries()].map(([module, rows]) =>
          rows.map((p, index) => (
            <tr key={p.code}>
              <td>
                {index === 0 ? <strong>{module}</strong> : null}
                <div>
                  <code>{p.code}</code>{" "}
                  {p.sensitive ? <span className="badge badge-warn">{t("sensitive")}</span> : null}
                </div>
              </td>
              <td>{p.description}</td>
              <td>
                <select
                  aria-label={`Scope for ${p.code}`}
                  disabled={readOnly}
                  value={scopeOf.get(p.code) ?? ""}
                  onChange={(e) => set(p.code, e.target.value)}
                >
                  <option value="">{t("notGranted")}</option>
                  {(p.organization_only ? ["organization"] : SCOPES).map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </td>
            </tr>
          )),
        )}
      </tbody>
    </table>
  );
}

export function RoleEditor() {
  const { id } = useParams();
  const creating = !id;
  const navigate = useNavigate();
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
      if (creating) navigate(`/roles/${data.id}`);
    },
  });
  const [actionError, setActionError] = useState<unknown>(null);
  async function act(action: () => Promise<unknown>, after?: () => void) {
    setActionError(null);
    try {
      await action();
      await queryClient.invalidateQueries({ queryKey: ["roles"] });
      await queryClient.invalidateQueries({ queryKey: ["role", id] });
      after?.();
    } catch (error) {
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
      actions={
        !creating && !readOnly ? (
          <>
            <Button
              onClick={() =>
                void act(() =>
                  call(
                    role.data?.is_active
                      ? rolesDeactivate({ path: { role_id: id ?? "" } })
                      : rolesReactivate({ path: { role_id: id ?? "" } }),
                  ),
                )
              }
            >
              {role.data?.is_active ? t("deactivate") : t("reactivate")}
            </Button>
            <Button
              kind="danger"
              onClick={() =>
                void act(
                  () => call(rolesDelete({ path: { role_id: id ?? "" } })),
                  () => navigate("/roles"),
                )
              }
            >
              {t("delete")}
            </Button>
          </>
        ) : undefined
      }
    >
      {system ? <Notice>{t("systemRole")}</Notice> : null}
      <ErrorBanner error={actionError ?? save.error ?? permissions.error} />
      {save.isSuccess && !creating ? <Notice>{t("saved")}</Notice> : null}
      <form
        noValidate
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <div className="card grid">
          <Field
            label={t("name")}
            value={name}
            readOnly={readOnly}
            onChange={(e) => setName(e.target.value)}
            error={fieldError(save.error, "name")}
          />
          <Field
            label={t("description")}
            value={description}
            readOnly={readOnly}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>
        <div className="card">
          <h2>{t("grants")}</h2>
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
        </div>
        {!readOnly ? (
          <Button kind="primary" type="submit" busy={save.isPending}>
            {creating ? t("create") : t("save")}
          </Button>
        ) : null}
      </form>
    </Page>
  );
}
