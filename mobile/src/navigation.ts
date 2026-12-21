import type { Me } from "@orgflow/api-client";

import { reachBeyondOwn } from "./admin/permissions";
import { can } from "./session";

export type TabKey = "index" | "directory" | "organization" | "profile";

/** What the signed-in user may see (usability only; the server enforces every call). */
export type Access = {
  /** People tab: the people module is on and the user holds people.employee.view. */
  directory: boolean;
  /** Organization tab: departments and branches, readable by every signed-in user (ORG-03, ORG-04). */
  structure: boolean;
  /** The person's rights go beyond their own record (menus by need). */
  reach: boolean;
  /** About segment: organization.profile.view with the organization module on. */
  organizationProfile: boolean;
};

export function accessFor(me: Me | null): Access {
  const moduleOn = (key: string) => Boolean(me?.modules.some((m) => m.key === key));
  const organizationOn = moduleOn("organization");
  return {
    directory: moduleOn("people") && can(me, "people.employee.view"),
    structure: organizationOn && me !== null,
    reach: reachBeyondOwn(me),
    organizationProfile: organizationOn && can(me, "organization.profile.view"),
  };
}

/** The navigation bar destinations that are visible for this user. Home and Me always are. */
export function tabsFor(me: Me | null): TabKey[] {
  const access = accessFor(me);
  const tabs: TabKey[] = ["index"];
  // The short menu of someone who sees only their own record: Home and Me.
  if (access.directory && access.reach) tabs.push("directory");
  if (access.structure && access.reach) tabs.push("organization");
  tabs.push("profile");
  return tabs;
}
