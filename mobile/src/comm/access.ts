/** What the signed-in user may see and do in the Phase 7 areas (usability only: the server enforces
 * every call). An area shows only when its module is on, its feature is on and the permission
 * (where the area needs one) is held. The Administrator holds none of these permissions and so
 * sees only what everybody sees (organization-wide announcements, the organization calendar). */
import type { Me } from "@orgflow/api-client";

import { featureOn } from "../features";
import { can } from "../session";

export type CommAccess = {
  announcements: boolean;
  /** Write and publish announcements. */
  announcementsWrite: boolean;
  /** The list of announcements I write or look after. */
  announcementsManage: boolean;
  /** Publishing to everyone, access levels and any person needs organization scope. */
  publishEverywhere: boolean;
  messages: boolean;
  direct: boolean;
  groups: boolean;
  moderate: boolean;
  documents: boolean;
  /** Make a top-level folder. */
  folderCreate: boolean;
  calendar: boolean;
  invitations: boolean;
  /** Make any event at all. */
  eventCreate: boolean;
  personalEvents: boolean;
  organizationEvents: boolean;
  departmentEvents: boolean;
  /** Anything under Communication on the Me tab. */
  any: boolean;
};

const moduleOn = (me: Me | null, key: string): boolean =>
  Boolean(me?.modules.some((m) => m.key === key));

export function commAccess(me: Me | null): CommAccess {
  const announcements = featureOn(me, "announcements.announcements");
  const messagesModule = moduleOn(me, "messaging") && can(me, "messaging.message.send");
  const a = {
    announcements,
    announcementsWrite: announcements && can(me, "announcements.announcement.publish"),
    announcementsManage:
      announcements &&
      (can(me, "announcements.announcement.publish") ||
        can(me, "announcements.announcement.manage") ||
        can(me, "announcements.report.view")),
    publishEverywhere: Boolean(
      me?.permissions["announcements.announcement.publish"]?.includes("organization"),
    ),
    messages: messagesModule,
    direct: messagesModule && featureOn(me, "messaging.direct"),
    groups:
      messagesModule && featureOn(me, "messaging.groups") && can(me, "messaging.group.create"),
    moderate: messagesModule && can(me, "messaging.admin.moderate"),
    documents: featureOn(me, "documents.folders"),
    folderCreate: featureOn(me, "documents.folders") && can(me, "documents.folder.create"),
    calendar: featureOn(me, "calendar.events"),
    invitations: featureOn(me, "calendar.invitations"),
    personalEvents: featureOn(me, "calendar.events") && can(me, "calendar.event.create"),
    organizationEvents: featureOn(me, "calendar.events") && can(me, "calendar.organization.manage"),
    departmentEvents: featureOn(me, "calendar.events") && can(me, "calendar.department.manage"),
  };
  const eventCreate = a.personalEvents || a.organizationEvents || a.departmentEvents;
  return {
    ...a,
    eventCreate,
    any: a.announcements || a.messages || a.documents || a.calendar,
  };
}
