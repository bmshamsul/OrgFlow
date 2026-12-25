/** What the signed-in user may see and do in HR records (usability only: the server enforces every
 * call). A part shows only when the HR module is on, the part's feature is on and the permission is
 * held. */
import type { Me } from "@orgflow/api-client";

import { featureOn } from "../features";
import { can } from "../session";

export type HrAccess = {
  /** The module and the profiles feature are on (definitions and self-service need it). */
  profiles: boolean;
  /** Another employee's profile (Details tab). */
  viewProfile: boolean;
  updateProfile: boolean;
  /** Private fields can be changed (the server also checks this). */
  updatePrivate: boolean;
  /** Private fields of other employees are listed (hr.private.view). */
  viewPrivate: boolean;
  /** The documents feature is on (document types can be requested). */
  documents: boolean;
  viewDocuments: boolean;
  manageDocuments: boolean;
  viewHistory: boolean;
  manageHistory: boolean;
  /** Equipment issued to employees. */
  viewEquipment: boolean;
  manageEquipment: boolean;
  /** Your own equipment list (Me tab). */
  selfEquipment: boolean;
  viewOnboarding: boolean;
  manageOnboarding: boolean;
  /** Exits and offboarding: the Exit tab of a profile. */
  exits: boolean;
  /** Fields, sections, document types and onboarding templates. */
  manageFields: boolean;
  /** Anything an HR administrator can configure. */
  configure: boolean;
  /** The Me tab: own record (profile, documents, history, tasks). */
  self: boolean;
  selfProfile: boolean;
  selfDocuments: boolean;
  selfHistory: boolean;
  selfTasks: boolean;
  /** The tabs of an employee profile. */
  anyTab: boolean;
};

export function hrAccess(me: Me | null): HrAccess {
  const module = Boolean(me?.modules.some((m) => m.key === "hr"));
  const profiles = module && featureOn(me, "hr.profiles");
  const documents = module && featureOn(me, "hr.documents");
  const history = module && featureOn(me, "hr.history");
  const onboarding = module && featureOn(me, "hr.onboarding");
  const exits = module && featureOn(me, "hr.exits");
  const a = {
    profiles,
    viewProfile: profiles && can(me, "hr.profile.view"),
    updateProfile: profiles && can(me, "hr.profile.update"),
    viewPrivate: profiles && can(me, "hr.private.view"),
    updatePrivate: profiles && can(me, "hr.private.update") && can(me, "hr.private.view"),
    documents,
    viewDocuments: documents && can(me, "hr.document.view"),
    manageDocuments: documents && can(me, "hr.document.manage"),
    viewHistory: history && can(me, "hr.history.view"),
    manageHistory: history && can(me, "hr.history.manage"),
    viewEquipment: profiles && can(me, "hr.equipment.view"),
    manageEquipment: profiles && can(me, "hr.equipment.manage"),
    viewOnboarding: onboarding && can(me, "hr.onboarding.view"),
    manageOnboarding: onboarding && can(me, "hr.onboarding.manage"),
    exits: exits && can(me, "hr.exit.manage"),
    manageFields: module && can(me, "hr.field.manage"),
  };
  const linked = Boolean(me?.employee);
  const self = linked && (profiles || documents || history || onboarding);
  return {
    ...a,
    selfProfile: linked && profiles,
    selfDocuments: linked && documents,
    selfEquipment: linked && profiles,
    selfHistory: linked && history,
    selfTasks: onboarding,
    configure: a.manageFields,
    self,
    anyTab:
      a.viewProfile ||
      a.viewEquipment ||
      a.viewDocuments ||
      a.viewHistory ||
      a.viewOnboarding ||
      a.manageOnboarding ||
      a.exits,
  };
}
