import {
  payrollEmployeePaymentMethodGet,
  payrollPaymentFileOptions,
  payrollPaymentInstitutionsList,
  payrollPaymentLayoutsList,
  payrollRunPaymentFilesList,
} from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";

import { call } from "./api";
import { t } from "./strings";

/** Salary payment (delivery B): types and queries. The generated client types the loose parts of
 * these bodies as plain objects, so they are described here once. */

export type Institution = {
  id: string;
  kind: "bank" | "wallet";
  name: string;
  routing_number: string;
  is_active: boolean;
  in_use: boolean;
};

export type LayoutColumn = {
  field: string;
  label: string;
  width: number | string | null;
  align: "left" | "right";
  pad: " " | "0";
  text: string;
};

export type LayoutSpec = {
  file_type: "csv" | "fixed_width" | "text_delimited";
  separator: string;
  quote: "minimal" | "all" | "none";
  header_row: boolean;
  header_text: string;
  trailer_text: string;
  line_ending: "crlf" | "lf";
  encoding: "utf-8" | "ascii";
  date_format: string;
  amount: { decimals: number | string; thousands: string; decimal_mark: string };
  debit_account: string;
  filter: { kinds: string[]; institution_ids: string[] };
  columns: LayoutColumn[];
};

export type AppliesTo = "bank" | "mobile_wallet" | "any";

export type Layout = {
  id: string;
  name: string;
  applies_to: AppliesTo;
  is_active: boolean;
  is_example: boolean;
  spec: LayoutSpec;
};

export type FileOptions = {
  fields: { code: string; label: string; for: "bank" | "wallet" | "both" }[];
  file_types: string[];
  date_formats: string[];
  separators: string[];
  file_placeholders: string[];
  reference_placeholders: string[];
  max_columns: number;
};

export type PaymentMethod = {
  id: string;
  kind: "bank" | "mobile_wallet" | "cash" | "cheque";
  kind_label: string;
  institution: { id: string; name: string } | null;
  branch_name: string;
  routing_number: string;
  account_name: string;
  account_number: string;
  wallet_number: string;
  effective_from: string;
  effective_to: string | null;
  masked: boolean;
};

export type MethodChange = {
  id: string;
  employee: { id: string; employee_code: string; full_name: string };
  status: "pending" | "approved" | "rejected" | "cancelled";
  effective_from: string;
  reason: string;
  requested_by: { id: string; name: string };
  requested_at: string;
  proposed: {
    kind: string;
    institution: { id: string; name: string } | null;
    branch_name: string;
    account_name: string;
    account_number: string;
    wallet_number: string;
  };
  can: { approve: boolean; reject: boolean; cancel: boolean };
};

export type EmployeeMethod = {
  current: PaymentMethod | null;
  history: PaymentMethod[];
  pending: MethodChange | null;
  can_see_full: boolean;
};

export type PaymentExport = {
  id: string;
  run_id: string | null;
  layout: { id: string | null; name: string };
  filename: string;
  included_count: number;
  total: string;
  currency: string;
  excluded: {
    employee_code: string;
    employee_name: string;
    reason: string;
    reason_text: string;
  }[];
  created_at: string;
  created_by: { id: string; name: string } | null;
};

const as = <T>(value: unknown): T => value as T;

export function usePaymentInstitutions(enabled = true, includeInactive = true) {
  return useQuery({
    enabled,
    queryKey: ["payroll", "payment-institutions", includeInactive],
    queryFn: () =>
      call(payrollPaymentInstitutionsList({ query: { include_inactive: includeInactive } })).then(
        (rows) => as<Institution[]>(rows),
      ),
    retry: false,
  });
}

export function usePaymentLayouts(enabled = true, includeInactive = true) {
  return useQuery({
    enabled,
    queryKey: ["payroll", "payment-layouts", includeInactive],
    queryFn: () =>
      call(payrollPaymentLayoutsList({ query: { include_inactive: includeInactive } })).then(
        (rows) => as<Layout[]>(rows),
      ),
    retry: false,
  });
}

export function usePaymentFileOptions(enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["payroll", "payment-file-options"],
    queryFn: () => call(payrollPaymentFileOptions()).then((o) => as<FileOptions>(o)),
    retry: false,
    staleTime: 5 * 60_000,
  });
}

export function useEmployeePaymentMethod(employeeId: string, enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: ["payroll", "payment-method", employeeId],
    queryFn: () =>
      call(payrollEmployeePaymentMethodGet({ path: { employee_id: employeeId } })).then((r) =>
        as<EmployeeMethod>(r),
      ),
    retry: false,
  });
}

export function useRunPaymentFiles(runId: string, enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: ["payroll", "payment-files", runId],
    queryFn: () =>
      call(payrollRunPaymentFilesList({ path: { run_id: runId } })).then((rows) =>
        as<PaymentExport[]>(rows),
      ),
    retry: false,
  });
}

export function appliesLabel(value: AppliesTo): string {
  return value === "bank"
    ? t("pfAppliesBank")
    : value === "mobile_wallet"
      ? t("pfAppliesWallet")
      : t("pfAppliesAny");
}

export function methodKindLabel(kind: string): string {
  return kind === "bank"
    ? t("pfMethodBank")
    : kind === "mobile_wallet"
      ? t("pfMethodWallet")
      : kind === "cash"
        ? t("pfMethodCash")
        : t("pfMethodCheque");
}

export function reasonText(reason: string, fallback: string): string {
  switch (reason) {
    case "no_method":
      return t("pfReasonNoMethod");
    case "cash_or_cheque":
      return t("pfReasonCash");
    case "other_method":
      return t("pfReasonOtherMethod");
    case "other_institution":
      return t("pfReasonOtherInstitution");
    case "no_pay":
      return t("pfReasonNoPay");
    default:
      return fallback;
  }
}
