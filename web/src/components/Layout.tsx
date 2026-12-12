import { NavLink, Outlet } from "react-router";

import { can, moduleOn } from "../permissions";
import { useSession } from "../session";
import { t, type MessageKey } from "../strings";
import { Button } from "./ui";

type Item = { to: string; label: MessageKey; visible: boolean };

/** Shell and navigation built from ``/me`` (visibility only; every call is enforced by the server). */
export function Layout() {
  const { me, signOut } = useSession();
  const items: Item[] = [
    { to: "/", label: "home", visible: true },
    { to: "/organization", label: "organization", visible: can(me, "organization.profile.view") },
    { to: "/departments", label: "departments", visible: moduleOn(me, "organization") },
    { to: "/branches", label: "branches", visible: moduleOn(me, "organization") },
    {
      to: "/employees",
      label: "employees",
      visible: moduleOn(me, "people") && can(me, "people.employee.view"),
    },
    { to: "/users", label: "users", visible: can(me, "accounts.user.view") },
    { to: "/roles", label: "roles", visible: can(me, "accounts.role.view") },
    { to: "/modules", label: "modules", visible: can(me, "modules.config.manage") },
    { to: "/audit", label: "auditLog", visible: can(me, "audit.log.view") },
    { to: "/login-history", label: "loginHistory", visible: can(me, "audit.login_history.view") },
  ];
  return (
    <div className="shell">
      <a href="#main" className="skip-link">
        {t("skipToContent")}
      </a>
      <header className="topbar">
        <span className="brand">{me?.organization?.name ?? t("appName")}</span>
        <span className="muted">{t("signedInAs", { email: me?.user.email ?? "" })}</span>
        <NavLink to="/account">{t("account")}</NavLink>
        <Button onClick={() => void signOut()}>{t("signOut")}</Button>
      </header>
      <div className="body">
        <nav aria-label={t("mainNavigation")} className="sidebar">
          <ul>
            {items
              .filter((item) => item.visible)
              .map((item) => (
                <li key={item.to}>
                  <NavLink to={item.to} end={item.to === "/"}>
                    {t(item.label)}
                  </NavLink>
                </li>
              ))}
          </ul>
        </nav>
        <main id="main" tabIndex={-1}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}
