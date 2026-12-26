/** What the signed-in user may open in Training on the phone (usability only: the server decides
 * every call). Everyone with an employee record browses the catalogue, sees their own training and
 * asks for a course while the module and the matching feature are on. Team training is offered to
 * people who hold a Training right that reaches others (a line manager's ready-made level holds
 * ``training.report.view``); HR's administration stays on the web. */
import type { Me } from "@orgflow/api-client";

import { featureOn } from "../features";
import { can } from "../session";

export type TrainingAccess = {
  /** Upcoming and past enrolments. */
  mine: boolean;
  certificates: boolean;
  /** Browse the active courses. */
  courses: boolean;
  /** Ask for a course and follow the requests. */
  requests: boolean;
  /** Enrolments and open requests of the people who report to me. */
  team: boolean;
  /** The Me tab shows "My training" / "Catalogue" / "Team" rows. */
  anyMine: boolean;
  anyCatalogue: boolean;
  any: boolean;
};

export function trainingAccess(me: Me | null): TrainingAccess {
  const person = Boolean(me?.employee);
  const catalogue = featureOn(me, "training.catalogue") && person;
  const mine = catalogue;
  const certificates = featureOn(me, "training.certificates") && person;
  const courses = catalogue;
  const requests = featureOn(me, "training.requests") && person;
  const team =
    (catalogue || requests) &&
    (can(me, "training.report.view") || can(me, "training.enrolment.manage"));
  const anyMine = mine || certificates;
  const anyCatalogue = courses || requests;
  return {
    mine,
    certificates,
    courses,
    requests,
    team,
    anyMine,
    anyCatalogue,
    any: anyMine || anyCatalogue || team,
  };
}
