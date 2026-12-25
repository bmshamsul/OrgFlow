/** Shapes and loaders of exits and final settlements (delivery B). The API types many nested
 * objects as free-form maps; these are the shapes it really sends. */
import {
  hrEmployeeExitGet,
  hrExitTypesList,
  payrollMySettlement,
  payrollSettlementSettingsGet,
  payrollSettlementsGet,
  payrollSettlementsList,
} from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";

import { call } from "./api";
import { as } from "./payrollData";
import { featureOn, moduleOn } from "./permissions";
import { hasMessage, t, type MessageKey } from "./strings";

export type ExitType = { id: string; key: string; name: string; is_active: boolean; order: number };

export type ExitRow = {
  id: string;
  employee: { id: string; employee_code: string; full_name: string };
  status: "planned" | "ended" | "cancelled";
  exit_type: { key: string; name: string };
  notice_given_on: string | null;
  last_working_day: string;
  rehire_eligible: boolean | null;
  deactivate_account: boolean;
  ended_at: string | null;
  account_deactivated_at: string | null;
  settlement_status: string | null;
  checklist_id: string | null;
  can_see_private: boolean;
  reason?: string;
  interview_notes?: string;
};

export type SettlementLine = {
  code: string;
  name: string;
  kind: "earning" | "deduction" | "info";
  amount: string;
  basis: string;
  taxable?: boolean;
  manual_id?: string;
};

export type ManualLine = {
  id: string;
  kind: "earning" | "deduction";
  label: string;
  amount: string;
  reason: string;
  taxable: boolean;
};

export type Settlement = {
  id: string;
  employee: { id: string; employee_code: string; full_name: string };
  status: "draft" | "submitted" | "approved" | "paid" | "cancelled";
  exit_type: { key: string; name: string };
  notice_given_on: string | null;
  last_working_day: string;
  currency: string;
  gross: string;
  deductions: string;
  net: string;
  paid_on: string | null;
  paid_method: string;
  paid_reference: string;
  decision_note: string;
  lines?: SettlementLine[];
  warnings?: string[];
  manual?: ManualLine[];
  notice_waived?: boolean;
  notice_waive_reason?: string;
  frozen?: boolean;
  can_approve?: boolean;
  parties?: { prepared_by: string; submitted_by: string; approved_by: string; paid_by: string };
};

export type SettlementSettings = {
  leave_type_ids: string[];
  encash_cap_days: number;
  encash_basis: "basic" | "gross";
  encash_taxable: boolean;
  gratuity_exit_types: string[];
  gratuity_taxable: boolean;
  pf_mode: "off" | "information" | "included";
  notice_days: number;
  notice_days_by_type: Record<string, number>;
  notice_exit_types: string[];
  notice_deduct: boolean;
  advances_deduct: boolean;
  apply_attendance_effects: boolean;
  to_confirm: string[];
  leave_types: { id: string; name: string }[];
  leave_available: boolean;
  advances_available: boolean;
  exit_types: { key: string; name: string }[];
};

export const exitOn = (me: Parameters<typeof moduleOn>[0]): boolean =>
  moduleOn(me, "hr") && featureOn(me, "hr", "exits");

export const settlementsOn = (me: Parameters<typeof moduleOn>[0]): boolean =>
  moduleOn(me, "payroll") && featureOn(me, "payroll", "settlements");

export function useExitTypes(enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["hr", "exit-types"],
    queryFn: () => call(hrExitTypesList()).then((rows) => as<ExitType[]>(rows)),
    retry: false,
  });
}

export function useEmployeeExit(employeeId: string, enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["hr", "exit", employeeId],
    queryFn: async (): Promise<ExitRow | null> => {
      const found = as<ExitRow | { status: "none" }>(
        await call(hrEmployeeExitGet({ path: { employee_id: employeeId } })),
      );
      return found.status === "none" ? null : (found as ExitRow);
    },
    retry: false,
  });
}

export function useSettlements(status: string, enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["payroll", "settlements"],
    select: (rows: Settlement[]) => (status ? rows.filter((row) => row.status === status) : rows),
    queryFn: () => call(payrollSettlementsList()).then((rows) => as<Settlement[]>(rows)),
    retry: false,
  });
}

export function useSettlement(id: string, enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["payroll", "settlement", id],
    queryFn: () =>
      call(payrollSettlementsGet({ path: { settlement_id: id } })).then((row) =>
        as<Settlement>(row),
      ),
    retry: false,
  });
}

export function useMySettlement(enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["payroll", "my-settlement"],
    queryFn: async (): Promise<Settlement | null> => {
      try {
        return as<Settlement>(await call(payrollMySettlement()));
      } catch (caught) {
        if ((caught as { status?: number }).status === 404) return null;
        throw caught;
      }
    },
    retry: false,
  });
}

export function useSettlementSettings(enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["payroll", "settlement-settings"],
    queryFn: () => call(payrollSettlementSettingsGet()).then((row) => as<SettlementSettings>(row)),
    retry: false,
  });
}

export const statusLabel = (status: string): string =>
  hasMessage(`stlStatus_${status}`) ? t(`stlStatus_${status}` as MessageKey) : status;

export const methodLabel = (method: string): string =>
  hasMessage(`stlMethod_${method}`) ? t(`stlMethod_${method}` as MessageKey) : method;
