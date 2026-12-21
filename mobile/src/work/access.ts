/** What the signed-in user may see and do in Requisitions, Tasks, Projects and Forms (usability
 * only: the server enforces every call). A part shows only when its module is on, its feature is on
 * and the permission is held. */
import type { Me } from "@orgflow/api-client";

import { featureOn } from "../features";
import { can } from "../session";

const moduleOn = (me: Me | null, key: string): boolean =>
  Boolean(me?.modules.some((m) => m.key === key));

export type WorkAccess = {
  reqMine: boolean;
  reqTeam: boolean;
  reqReport: boolean;
  reqTypes: boolean;
  tasksMine: boolean;
  tasksLists: boolean;
  tasksTeam: boolean;
  tasksReport: boolean;
  projects: boolean;
  projectsCreate: boolean;
  projectsReport: boolean;
  formsFill: boolean;
  formsRead: boolean;
  formsManage: boolean;
  /** Anything of the four under "Work" on the Me tab. */
  any: boolean;
  /** Anything in the administration part (types, forms, reports). */
  admin: boolean;
};

export function workAccess(me: Me | null): WorkAccess {
  const req = moduleOn(me, "requisitions");
  const tasks = moduleOn(me, "tasks");
  const projects = moduleOn(me, "projects");
  const forms = moduleOn(me, "forms");
  const a = {
    reqMine:
      req && featureOn(me, "requisitions.requests") && can(me, "requisitions.request.create"),
    reqTeam: req && featureOn(me, "requisitions.requests") && can(me, "requisitions.request.view"),
    reqReport: req && featureOn(me, "requisitions.reports") && can(me, "requisitions.report.view"),
    reqTypes: req && featureOn(me, "requisitions.types") && can(me, "requisitions.type.manage"),
    tasksMine: tasks && featureOn(me, "tasks.tasks") && can(me, "tasks.task.create"),
    tasksLists: tasks && featureOn(me, "tasks.personal-lists") && can(me, "tasks.task.create"),
    tasksTeam: tasks && featureOn(me, "tasks.tasks") && can(me, "tasks.task.view"),
    tasksReport: tasks && featureOn(me, "tasks.reports") && can(me, "tasks.report.view"),
    projects:
      projects &&
      featureOn(me, "projects.projects") &&
      (Boolean(me?.employee) ||
        can(me, "projects.project.view") ||
        can(me, "projects.project.manage") ||
        can(me, "projects.project.create")),
    projectsCreate:
      projects && featureOn(me, "projects.projects") && can(me, "projects.project.create"),
    projectsReport:
      projects && featureOn(me, "projects.reports") && can(me, "projects.report.view"),
    formsFill: forms && featureOn(me, "forms.submissions") && can(me, "forms.submission.create"),
    formsRead: forms && featureOn(me, "forms.submissions") && can(me, "forms.submission.view"),
    formsManage: forms && featureOn(me, "forms.forms") && can(me, "forms.form.manage"),
  };
  const admin = a.reqTypes || a.formsManage;
  return {
    ...a,
    admin,
    any:
      a.reqMine ||
      a.reqTeam ||
      a.reqReport ||
      a.tasksMine ||
      a.tasksTeam ||
      a.tasksReport ||
      a.projects ||
      a.projectsReport ||
      a.formsFill ||
      a.formsRead ||
      admin,
  };
}
