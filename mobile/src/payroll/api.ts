/** The payroll calls, each reply given the shape the server really sends (the generated client
 * types most of them as open records). */
import {
  payrollAttendanceEffectsGet,
  payrollComponentsList,
  payrollEmployeePayslips,
  payrollEmployeeSalaryHistory,
  payrollImportsList,
  payrollInputsGet,
  payrollMyPayslips,
  payrollRunAdjustmentsList,
  payrollRunLines,
  payrollRunsGet,
  payrollRunsList,
  payrollBonusTypesList,
  payrollSettingsGet,
  payrollSalaryChangesList,
  payrollStatutoryGet,
  payrollStructuresList,
  payrollTaxYearsList,
} from "@orgflow/api-client";

import { call, type Outcome } from "../admin/api";
import type {
  Adjustment,
  AttendanceEffects,
  Component,
  ImportBatch,
  InputRow,
  Line,
  Page,
  BonusType,
  PaySettings,
  Payslip,
  Run,
  Salary,
  SalaryChange,
  Statutory,
  Structure,
  TaxYear,
} from "./model";

type Settled<T> = { data?: T; error?: unknown; response?: Response };

/** Runs a generated-client call and gives its reply the shape ``T``. */
export function payCall<T>(request: Promise<unknown>): Promise<Outcome<T>> {
  return call<T>(request as Promise<Settled<T>>);
}

export const PAGE_SIZE = 25;

export const loadMyPayslips = (page: number) =>
  payCall<Page<Payslip>>(payrollMyPayslips({ query: { page, page_size: PAGE_SIZE } }));

export const loadEmployeePayslips = (employeeId: string, page: number) =>
  payCall<Page<Payslip>>(
    payrollEmployeePayslips({
      path: { employee_id: employeeId },
      query: { page, page_size: PAGE_SIZE },
    }),
  );

export const loadRuns = (page: number) =>
  payCall<Page<Run>>(payrollRunsList({ query: { page, page_size: PAGE_SIZE } }));

export const loadSalaryChanges = (status: string, page: number, employeeId?: string) =>
  payCall<Page<SalaryChange>>(
    payrollSalaryChangesList({
      query: {
        status,
        page,
        page_size: PAGE_SIZE,
        ...(employeeId ? { employee: employeeId } : {}),
      },
    }),
  );

export const loadRun = (runId: string) => payCall<Run>(payrollRunsGet({ path: { run_id: runId } }));

export const loadLines = (
  runId: string,
  page: number,
  filter: { q?: string; warnings?: boolean } = {},
) =>
  payCall<Page<Line>>(
    payrollRunLines({
      path: { run_id: runId },
      query: {
        page,
        page_size: PAGE_SIZE,
        ...(filter.q ? { q: filter.q } : {}),
        ...(filter.warnings ? { warnings: true } : {}),
      },
    }),
  );

export const loadAdjustments = (runId: string) =>
  payCall<Adjustment[]>(payrollRunAdjustmentsList({ path: { run_id: runId } }));

export const loadInputs = (month: string, page: number, q: string) =>
  payCall<Page<InputRow> & { period: { month: string; status: string } }>(
    payrollInputsGet({
      path: { month },
      query: { page, page_size: PAGE_SIZE, ...(q ? { q } : {}) },
    }),
  );

export const loadSalaryHistory = (employeeId: string) =>
  payCall<Salary[]>(payrollEmployeeSalaryHistory({ path: { employee_id: employeeId } }));

export const loadComponents = (includeInactive = true) =>
  payCall<Component[]>(
    payrollComponentsList({ query: includeInactive ? { include_inactive: true } : {} }),
  );

export const loadPaySettings = () => payCall<PaySettings>(payrollSettingsGet());

export const loadAttendanceEffects = () =>
  payCall<AttendanceEffects>(payrollAttendanceEffectsGet());

export const loadStatutory = () => payCall<Statutory>(payrollStatutoryGet());
export const loadTaxYears = () => payCall<TaxYear[]>(payrollTaxYearsList());
export const loadBonusTypes = () =>
  payCall<BonusType[]>(payrollBonusTypesList({ query: { include_inactive: true } }));

export const loadStructures = (includeInactive = true) =>
  payCall<Structure[]>(
    payrollStructuresList({ query: includeInactive ? { include_inactive: true } : {} }),
  );

export const loadImports = (page: number) =>
  payCall<Page<ImportBatch>>(payrollImportsList({ query: { page, page_size: PAGE_SIZE } }));
