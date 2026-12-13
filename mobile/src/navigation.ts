import type { Me } from "@orgflow/api-client";

import { can } from "./session";
import type { MessageKey } from "./strings";

export type Section = {
  key: string;
  label: MessageKey;
  href: "/directory" | "/profile" | "/server" | "/organization" | "/structure";
};

/** Sections for the home screen, from ``/me`` (usability only; the server enforces every call). */
export function sectionsFor(me: Me | null): Section[] {
  const sections: Section[] = [];
  const peopleOn = Boolean(me?.modules.some((m) => m.key === "people"));
  if (peopleOn && can(me, "people.employee.view")) {
    sections.push({ key: "directory", label: "directory", href: "/directory" });
  }
  const organizationOn = Boolean(me?.modules.some((m) => m.key === "organization"));
  if (organizationOn && can(me, "organization.profile.view")) {
    sections.push({ key: "organization", label: "organization", href: "/organization" });
  }
  if (organizationOn && me) {
    // Departments and branches are readable by every signed-in user (ORG-03, ORG-04: mobile read).
    sections.push({ key: "structure", label: "structure", href: "/structure" });
  }
  sections.push({ key: "profile", label: "profile", href: "/profile" });
  sections.push({ key: "server", label: "serverInfo", href: "/server" });
  return sections;
}
