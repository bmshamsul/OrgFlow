/** The Phase 7 calls, each reply given the shape the server really sends. */
import {
  announcementsList,
  announcementsManaged,
  announcementsReaders,
  announcementsReport,
  announcementsSummary,
  calendarEventsGet,
  calendarEventsList,
  calendarInvitations,
  calendarPeople,
  documentsDocumentsGet,
  documentsFolderDocuments,
  documentsFoldersGet,
  documentsFoldersList,
  documentsSearch,
  employeesList,
  messagingConversationsGet,
  messagingConversationsList,
  messagingMessagesList,
  messagingPeople,
  messagingReportsList,
  messagingSearch,
  messagingSummary,
} from "@orgflow/api-client";

import { call, type Outcome } from "../admin/api";
import type {
  AnnouncementReader,
  AnnouncementReport,
  AnnouncementRow,
  AnnouncementSummary,
  CalendarEvent,
  CalendarFeed,
  ConversationDetail,
  ConversationList,
  DocumentDetail,
  DocumentRow,
  FolderDetail,
  FolderRow,
  Invitation,
  MessageHit,
  MessagePage,
  MessageReport,
  MessagingSummary,
  Page,
  PersonRef,
} from "./model";

type Settled<T> = { data?: T; error?: unknown; response?: Response };

/** Runs a generated-client call and gives its reply the shape ``T``. */
export function ccall<T>(request: Promise<unknown>): Promise<Outcome<T>> {
  return call<T>(request as Promise<Settled<T>>);
}

export const PAGE_SIZE = 20;

// announcements
export const loadAnnouncements = (page: number, filter: string) =>
  ccall<Page<AnnouncementRow>>(
    announcementsList({
      query: {
        page,
        page_size: PAGE_SIZE,
        ...(filter === "unread" ? { unread: true } : {}),
        ...(filter === "pending" ? { pending: true } : {}),
      },
    }),
  );

export const loadManagedAnnouncements = (page: number, status: string, mine: boolean) =>
  ccall<Page<AnnouncementRow>>(
    announcementsManaged({
      query: {
        page,
        page_size: PAGE_SIZE,
        ...(status ? { status } : {}),
        ...(mine ? { mine: true } : {}),
      },
    }),
  );

export const loadAnnouncementReport = (id: string) =>
  ccall<AnnouncementReport>(announcementsReport({ path: { announcement_id: id } }));

export const loadReaders = (id: string, which: string, page: number) =>
  ccall<Page<AnnouncementReader>>(
    announcementsReaders({
      path: { announcement_id: id },
      query: { which, page, page_size: PAGE_SIZE },
    }),
  );

export const loadAnnouncementsSummary = () => ccall<AnnouncementSummary>(announcementsSummary());

// messages
export const loadMessagingSummary = () => ccall<MessagingSummary>(messagingSummary());
export const loadConversations = () => ccall<ConversationList>(messagingConversationsList());
export const loadConversation = (id: string) =>
  ccall<ConversationDetail>(messagingConversationsGet({ path: { conversation_id: id } }));

export const loadMessages = (
  id: string,
  query: { before?: string; changed_since?: number; limit?: number },
) =>
  ccall<MessagePage>(
    messagingMessagesList({
      path: { conversation_id: id },
      query: {
        ...(query.before ? { before: query.before } : {}),
        ...(query.changed_since !== undefined ? { changed_since: query.changed_since } : {}),
        limit: query.limit ?? 50,
      },
    }),
  );

export const searchMessages = (q: string, page: number) =>
  ccall<Page<MessageHit>>(messagingSearch({ query: { q, page, page_size: PAGE_SIZE } }));

export const loadReports = (status: string, page: number) =>
  ccall<Page<MessageReport>>(
    messagingReportsList({ query: { status, page, page_size: PAGE_SIZE } }),
  );

/** The people one may write to or invite, or (``employees``) the directory. */
export type PeopleSource = "employees" | "messaging" | "calendar";

export async function searchPeople(source: PeopleSource, q: string): Promise<PersonRef[]> {
  const query = { q: q || undefined, page_size: 20 };
  if (source === "employees") {
    const result = await call(employeesList({ query }));
    if (!result.ok) return [];
    return result.data.results
      .filter((e) => e.user_id)
      .map((e) => ({
        id: e.user_id as string,
        name: e.full_name,
        employee_id: e.id,
        job_title: e.job_title ?? "",
      }));
  }
  const result = await ccall<Page<PersonRef>>(
    source === "messaging" ? messagingPeople({ query }) : calendarPeople({ query }),
  );
  return result.ok ? result.data.results : [];
}

// documents
export const loadFolders = (parent: string | null) =>
  ccall<FolderRow[]>(documentsFoldersList({ query: parent ? { parent } : {} }));
export const loadFolder = (id: string) =>
  ccall<FolderDetail>(documentsFoldersGet({ path: { folder_id: id } }));
export const loadFolderDocuments = (id: string, page: number) =>
  ccall<Page<DocumentRow>>(
    documentsFolderDocuments({ path: { folder_id: id }, query: { page, page_size: PAGE_SIZE } }),
  );
export const loadDocument = (id: string) =>
  ccall<DocumentDetail>(documentsDocumentsGet({ path: { document_id: id } }));
export const findDocuments = (q: string, page: number) =>
  ccall<Page<DocumentRow>>(documentsSearch({ query: { q, page, page_size: PAGE_SIZE } }));

// calendar
export const loadFeed = (from: string, to: string, sources: string) =>
  ccall<CalendarFeed>(calendarEventsList({ query: { from, to, sources } }));
export const loadEvent = (id: string) =>
  ccall<CalendarEvent>(calendarEventsGet({ path: { event_id: id } }));
export const loadInvitations = (response: string, size = 10) =>
  ccall<Page<Invitation>>(calendarInvitations({ query: { response, page_size: size } }));
