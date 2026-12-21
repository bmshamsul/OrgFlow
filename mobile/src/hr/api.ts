/** The HR calls. The generated client types most HR replies as loose objects, so each reply is
 * given its real shape here, once. */
import {
  hrDocumentTypesList,
  hrDocumentsExpiring,
  hrEmployeeDocumentsList,
  hrEmployeeEquipmentList,
  hrEmployeeHistoryList,
  hrEmployeeNoteRights,
  hrEmployeeNotesCreate,
  hrEmployeeNotesList,
  hrEmployeeOnboardingList,
  hrEmployeeProfileGet,
  hrEmployeeRequestsList,
  hrFieldTypesList,
  hrFieldsList,
  hrMyDocumentsList,
  hrMyEquipmentList,
  hrMyHistoryList,
  hrMyOnboardingTasks,
  hrMyProfileGet,
  hrMyRequestsList,
  hrOnboardingTemplatesList,
} from "@orgflow/api-client";

import { call, type Outcome } from "../admin/api";
import type {
  Checklist,
  Definitions,
  DocumentType,
  Equipment,
  FieldType,
  HistoryEvent,
  EmployeeNote,
  HrDocument,
  NoteRights,
  OnboardingTask,
  Profile,
  ProfileRequest,
  Template,
} from "./model";

type Settled<T> = { data?: T; error?: unknown; response?: Response };

/** Runs a generated-client call and gives its reply the shape ``T``. */
export function hrCall<T>(request: Promise<unknown>): Promise<Outcome<T>> {
  return call<T>(request as Promise<Settled<T>>);
}

export type Page<T> = { count: number; page: number; page_size: number; results: T[] };

export const PAGE_SIZE = 20;

export const loadProfile = (employeeId: string | null) =>
  employeeId
    ? hrCall<Profile>(hrEmployeeProfileGet({ path: { employee_id: employeeId } }))
    : hrCall<Profile>(hrMyProfileGet());

export const loadDefinitions = (query: { onboarding?: boolean; include_inactive?: boolean } = {}) =>
  hrCall<Definitions>(hrFieldsList({ query }));

export const loadFieldTypes = () => hrCall<FieldType[]>(hrFieldTypesList());

export const loadDocumentTypes = (includeInactive = false) =>
  hrCall<DocumentType[]>(
    hrDocumentTypesList({ query: includeInactive ? { include_inactive: true } : {} }),
  );

export const loadDocuments = (employeeId: string | null, page: number) =>
  employeeId
    ? hrCall<Page<HrDocument>>(
        hrEmployeeDocumentsList({
          path: { employee_id: employeeId },
          query: { page, page_size: PAGE_SIZE },
        }),
      )
    : hrCall<Page<HrDocument>>(hrMyDocumentsList({ query: { page, page_size: PAGE_SIZE } }));

export const loadExpiringDocuments = (page: number, days = 30) =>
  hrCall<Page<HrDocument>>(hrDocumentsExpiring({ query: { page, page_size: PAGE_SIZE, days } }));

export const loadHistory = (employeeId: string | null, page: number) =>
  employeeId
    ? hrCall<Page<HistoryEvent>>(
        hrEmployeeHistoryList({
          path: { employee_id: employeeId },
          query: { page, page_size: PAGE_SIZE },
        }),
      )
    : hrCall<Page<HistoryEvent>>(hrMyHistoryList({ query: { page, page_size: PAGE_SIZE } }));

export const loadChecklists = (employeeId: string) =>
  hrCall<Checklist[]>(hrEmployeeOnboardingList({ path: { employee_id: employeeId } }));

export const loadMyTasks = (includeDone: boolean) =>
  hrCall<OnboardingTask[]>(hrMyOnboardingTasks({ query: { include_done: includeDone } }));

export const loadTemplates = () => hrCall<Template[]>(hrOnboardingTemplatesList());

export const loadMyRequests = () => hrCall<ProfileRequest[]>(hrMyRequestsList());

export const loadEmployeeRequests = (employeeId: string) =>
  hrCall<ProfileRequest[]>(hrEmployeeRequestsList({ path: { employee_id: employeeId } }));

export const loadEquipment = (employeeId: string | null) =>
  employeeId
    ? hrCall<Equipment[]>(hrEmployeeEquipmentList({ path: { employee_id: employeeId } }))
    : hrCall<Equipment[]>(hrMyEquipmentList());

export const loadNoteRights = (employeeId: string) =>
  hrCall<NoteRights>(hrEmployeeNoteRights({ path: { employee_id: employeeId } }));

export const loadNotes = (employeeId: string, page: number) =>
  hrCall<Page<EmployeeNote>>(
    hrEmployeeNotesList({
      path: { employee_id: employeeId },
      query: { page, page_size: PAGE_SIZE },
    }),
  );

export const addNote = (
  employeeId: string,
  body: string,
  visibility: "shared" | "private" = "shared",
) =>
  hrCall<EmployeeNote>(
    hrEmployeeNotesCreate({ path: { employee_id: employeeId }, body: { body, visibility } }),
  );
