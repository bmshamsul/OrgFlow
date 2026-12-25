/** What the signed-in user may see and do in Payroll (usability only: the server enforces every
 * call). A part shows only when the module is on, its feature is on and the permission is held.
 * Everybody with a linked employee sees their own published payslips without a permission. */
import type { Me } from "@orgflow/api-client";

import { featureOn } from "../features";
import { can } from "../session";

export type PayrollAccess = {
  /** My payslips (needs a linked employee). */
  mine: boolean;
  /** Payslips of others in scope. */
  viewPayslips: boolean;
  /** The list of runs and the review of one. */
  runs: boolean;
  /** Create, calculate, adjust and discard. */
  process: boolean;
  /** Finalize and publish. */
  finalize: boolean;
  inputs: boolean;
  /** Payment files of finalized runs. */
  paymentFiles: boolean;
  /** Salary of an employee. */
  viewSalary: boolean;
  manageSalary: boolean;
  /** The list of salary changes: those who ask for them and those who approve them. */
  salaryChanges: boolean;
  /** Components and structures: reading, then changing. */
  viewSetup: boolean;
  manageComponents: boolean;
  manageStructures: boolean;
  imports: boolean;
  /** Final settlements: the list, for the people who prepare or approve them. */
  settlements: boolean;
  /** The final settlements feature is on (an employee reads their own statement). */
  settlementOn: boolean;
  /** Anything under Payroll on the Me tab. */
  any: boolean;
  /** Anything in the payroll officer part of the Me tab (not the employee's own payslips). */
  officer: boolean;
  /** A tab on the employee profile. */
  profileTab: boolean;
};

export function payrollAccess(me: Me | null): PayrollAccess {
  const module = Boolean(me?.modules.some((m) => m.key === "payroll"));
  const structures = module && featureOn(me, "payroll.structures");
  const runs = module && featureOn(me, "payroll.runs");
  const payslips = module && featureOn(me, "payroll.payslips");
  const imports = module && featureOn(me, "payroll.imports");
  const settlementOn = module && featureOn(me, "payroll.settlements");
  const a = {
    mine: payslips && Boolean(me?.employee),
    viewPayslips: payslips && can(me, "payroll.payslip.view"),
    runs:
      runs &&
      (can(me, "payroll.run.view") ||
        can(me, "payroll.run.process") ||
        can(me, "payroll.run.finalize")),
    process: runs && can(me, "payroll.run.process"),
    finalize: runs && can(me, "payroll.run.finalize"),
    inputs: runs && can(me, "payroll.input.manage"),
    paymentFiles: runs && can(me, "payroll.payment_file.export"),
    viewSalary: structures && can(me, "payroll.salary.view"),
    manageSalary: structures && can(me, "payroll.salary.manage") && can(me, "payroll.salary.view"),
    salaryChanges:
      structures && (can(me, "payroll.salary.manage") || can(me, "payroll.salary.approve")),
    viewSetup:
      structures &&
      (can(me, "payroll.component.manage") ||
        can(me, "payroll.structure.manage") ||
        can(me, "payroll.salary.manage") ||
        can(me, "payroll.salary.view") ||
        can(me, "payroll.run.process")),
    manageComponents: structures && can(me, "payroll.component.manage"),
    manageStructures: structures && can(me, "payroll.structure.manage"),
    imports: imports && can(me, "payroll.import.manage"),
    settlementOn,
    settlements:
      settlementOn && (can(me, "payroll.settlement.manage") || can(me, "payroll.salary.approve")),
  };
  const officer =
    a.runs || a.inputs || a.viewSetup || a.imports || a.salaryChanges || a.settlements;
  return {
    ...a,
    officer,
    any: a.mine || officer,
    profileTab: a.viewSalary || a.viewPayslips,
  };
}
