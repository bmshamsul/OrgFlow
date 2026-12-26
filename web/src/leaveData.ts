/** Shapes and loaders shared by the leave, approval and notification screens. */
import {
  approvalsInbox,
  holidaysList,
  leaveTypesList,
  type Holiday,
  type LeaveType,
  type Me,
} from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";

import { call } from "./api";
import { formatDate } from "./format";
import { featureOn, moduleOn } from "./permissions";
import { useSession } from "./session";

/** Consumers of the approvals service: the Approvals area exists only while one has its module and
 * the feature that submits requests switched on (the server hides requests of an off feature). */
export const APPROVAL_CONSUMERS = [
  { module: "leave", feature: "applications" },
  { module: "attendance", feature: "corrections" },
  { module: "attendance", feature: "explanations" },
  { module: "requisitions", feature: "requests" },
  { module: "forms", feature: "submissions" },
  { module: "finance", feature: "expenses" },
  { module: "finance", feature: "advances" },
  { module: "recruitment", feature: "positions" },
  { module: "training", feature: "requests" },
] as const;

/** The API types many nested objects as free-form maps; these are the shapes it really sends. */
export type TypeRef = { id: string; name: string; code: string; color: number; paid: boolean };
export type PersonBrief = {
  id: string;
  employee_code?: string;
  full_name: string;
  department?: { id: string; name: string } | null;
  branch?: { id: string; name: string } | null;
};
export type YearPreview = {
  year: number;
  days: string;
  balance_before: string;
  balance_after: string;
};
export type Problem = { field: string | null; code: string; message: string };
export type Attachment = { id: string; name: string; size: number };
export type ReportRow = {
  department: { id: string; name: string } | null;
  leave_type: { id: string; name: string; color: number };
  days: string;
  applications: number;
};

export function as<T>(value: unknown): T {
  return value as T;
}

/** "2", "0.5", "1.5": decimals from the server without trailing zeros. */
export function formatDays(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "0";
  const number = Number(value);
  if (Number.isNaN(number)) return String(value);
  return String(Math.round(number * 100) / 100);
}

export function formatRange(start: string, end: string): string {
  return start === end ? formatDate(start) : `${formatDate(start)} to ${formatDate(end)}`;
}

export function isoDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export function approvalsAvailable(me: Me | null | undefined): boolean {
  return APPROVAL_CONSUMERS.some(
    (consumer) => moduleOn(me, consumer.module) && featureOn(me, consumer.module, consumer.feature),
  );
}

export function useApprovalsAvailable(): boolean {
  const { me } = useSession();
  return approvalsAvailable(me);
}

export function useLeaveOn(feature?: string): boolean {
  const { me } = useSession();
  return moduleOn(me, "leave") && (feature ? featureOn(me, "leave", feature) : true);
}

export function useLeaveTypes(includeInactive = false, enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["leave", "types", { includeInactive }],
    queryFn: (): Promise<LeaveType[]> =>
      call(leaveTypesList({ query: { include_inactive: includeInactive || undefined } })),
  });
}

export function useHolidays(year: number | undefined, enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["leave", "holidays", year],
    queryFn: (): Promise<Holiday[]> => call(holidaysList({ query: { year } })),
  });
}

/** Number of requests waiting for the signed-in person; refreshed every minute and on focus. */
export function usePendingApprovals(enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: ["approvals", "pending-count"],
    queryFn: async () => (await call(approvalsInbox({ query: { page_size: 1 } }))).count,
    refetchInterval: 60_000,
    refetchOnWindowFocus: "always",
    staleTime: 0,
  });
}
