/** The Phase 4 calls, each reply given the shape the server really sends (the generated client
 * types most of them as open records). */
import {
  formsAccessLevels,
  formsList,
  formsMySubmissions,
  formsOpenGet,
  formsOpenList,
  formsSubmissionsList,
  projectsGet,
  projectsList,
  projectsPeople,
  projectsReportSummary,
  requisitionTypesList,
  requisitionsList,
  requisitionsMyList,
  requisitionsReportSummary,
  taskListsList,
  tasksAssignable,
  tasksList,
  tasksMyList,
  tasksReportSummary,
} from "@orgflow/api-client";

import { call, type Outcome } from "../admin/api";
import type {
  FormDef,
  OpenForm,
  Page,
  Person,
  Project,
  ProjectReport,
  Requisition,
  RequisitionType,
  Submission,
  Task,
  TaskList,
} from "./model";

type Settled<T> = { data?: T; error?: unknown; response?: Response };

/** Runs a generated-client call and gives its reply the shape ``T``. */
export function wcall<T>(request: Promise<unknown>): Promise<Outcome<T>> {
  return call<T>(request as Promise<Settled<T>>);
}

export const PAGE_SIZE = 25;

export const loadMyRequisitions = (page: number, status: string) =>
  wcall<Page<Requisition>>(
    requisitionsMyList({ query: { page, page_size: PAGE_SIZE, ...(status ? { status } : {}) } }),
  );

export const loadTeamRequisitions = (page: number, status: string) =>
  wcall<Page<Requisition>>(
    requisitionsList({ query: { page, page_size: PAGE_SIZE, ...(status ? { status } : {}) } }),
  );

export const loadRequisitionTypes = (includeInactive = false) =>
  wcall<RequisitionType[]>(
    requisitionTypesList({ query: includeInactive ? { include_inactive: true } : {} }),
  );

export const loadRequisitionReport = (group: string, from: string, to: string) =>
  wcall<{
    rows: { key: string; label: string; count: number; amount: string }[];
    total_count: number;
    total_amount: string;
  }>(requisitionsReportSummary({ query: { group, from, to } }));

export const loadMyTasks = (
  view: string,
  page: number,
  list: string | null,
  q: string,
  size = PAGE_SIZE,
  status = "",
) =>
  wcall<Page<Task>>(
    tasksMyList({
      query: {
        view,
        page,
        page_size: size,
        ...(list ? { list } : {}),
        ...(q ? { q } : {}),
        ...(status ? { status } : {}),
      },
    }),
  );

export const loadTeamTasks = (page: number, status: string, overdue: boolean, size = PAGE_SIZE) =>
  wcall<Page<Task>>(
    tasksList({
      query: {
        page,
        page_size: size,
        ...(status ? { status } : {}),
        ...(overdue ? { overdue: true } : {}),
      },
    }),
  );

export const loadTaskLists = () => wcall<TaskList[]>(taskListsList());

export const loadAssignable = (q = "") =>
  wcall<Person[]>(tasksAssignable({ query: q ? { q } : {} }));

export const loadTaskReport = (group: string) =>
  wcall<{
    rows: {
      key: string;
      label: string;
      total: number;
      open: number;
      done: number;
      overdue: number;
    }[];
    totals: { total: number; open: number; done: number; overdue: number };
  }>(tasksReportSummary({ query: { group } }));

export const loadProjects = (page: number, status: string) =>
  wcall<Page<Project>>(
    projectsList({ query: { page, page_size: PAGE_SIZE, ...(status ? { status } : {}) } }),
  );

export const loadProject = (id: string) =>
  wcall<Project>(projectsGet({ path: { project_id: id } }));

export const loadProjectPeople = (q = "") =>
  wcall<Person[]>(projectsPeople({ query: q ? { q } : {} }));

export const loadProjectReport = () => wcall<ProjectReport>(projectsReportSummary({}));

export const loadOpenForms = () => wcall<OpenForm[]>(formsOpenList({}));

export const loadOpenForm = (id: string) =>
  wcall<OpenForm>(formsOpenGet({ path: { form_id: id } }));

export const loadMySubmissions = (page: number) =>
  wcall<Page<Submission>>(formsMySubmissions({ query: { page, page_size: PAGE_SIZE } }));

export const loadSubmissions = (page: number, form: string, status: string) =>
  wcall<Page<Submission>>(
    formsSubmissionsList({
      query: {
        page,
        page_size: PAGE_SIZE,
        ...(form ? { form } : {}),
        ...(status ? { status } : {}),
      },
    }),
  );

export const loadForms = () => wcall<FormDef[]>(formsList({}));

export const loadAccessLevels = () => wcall<{ id: string; name: string }[]>(formsAccessLevels({}));
