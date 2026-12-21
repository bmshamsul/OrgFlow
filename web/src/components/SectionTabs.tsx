import { Link, useLocation } from "react-router";

import { can, moduleOn } from "../permissions";
import { useSession } from "../session";
import { t, type MessageKey } from "../strings";

type Me = ReturnType<typeof useSession>["me"];

export type SectionTab = { to: string; label: MessageKey };

/** The pages the one "Organization" menu entry gathers, in order. */
export const ORGANIZATION_ROUTES = ["/org-chart", "/departments", "/branches"] as const;

/** The Organization tabs this person may open (the rules the three menu entries used). */
export function organizationTabs(me: Me): SectionTab[] {
  const tabs: SectionTab[] = [];
  if (moduleOn(me, "people") && can(me, "people.employee.view"))
    tabs.push({ to: "/org-chart", label: "orgChart" });
  if (moduleOn(me, "organization")) {
    tabs.push({ to: "/departments", label: "departments" });
    tabs.push({ to: "/branches", label: "branches" });
  }
  return tabs;
}

/** Links styled as tabs; the page open is marked with aria-current. */
export function SectionTabs({ label, tabs }: { label: string; tabs: SectionTab[] }) {
  const { pathname } = useLocation();
  if (tabs.length < 2) return null;
  return (
    <nav aria-label={label} className="section-tabs">
      <ul className="tablist">
        {tabs.map((tab) => {
          const current = pathname === tab.to || pathname.startsWith(`${tab.to}/`);
          return (
            <li key={tab.to}>
              <Link
                to={tab.to}
                className="tab"
                aria-current={current ? "page" : undefined}
                data-current={current || undefined}
              >
                {t(tab.label)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** The tab bar of the three Organization pages. */
export function OrganizationTabs() {
  const { me } = useSession();
  return <SectionTabs label={t("navOrganization")} tabs={organizationTabs(me)} />;
}
