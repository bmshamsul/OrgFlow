"""Payroll errors with stable codes (api-standards.md 9)."""

from orgflow.common.errors import Conflict, PermissionDenied


class RunFinalized(Conflict):
    code = "RUN_FINALIZED"
    default_message = "This payroll run is finalized and cannot be changed."


class RunNotCalculated(Conflict):
    code = "RUN_NOT_CALCULATED"
    default_message = "Calculate the payroll run first."


class RunStale(Conflict):
    code = "RUN_STALE"
    default_message = (
        "Inputs, adjustments or salaries changed since the last calculation. Recalculate first."
    )


class RunBusy(Conflict):
    code = "RUN_CALCULATING"
    default_message = "This payroll run is being calculated."


class SelfPayroll(PermissionDenied):
    code = "SELF_PAYROLL"
    default_message = (
        "This run contains your own salary. Another person with the finalize right "
        "must finalize it."
    )


class OwnSalary(PermissionDenied):
    code = "OWN_SALARY"
    default_message = "Nobody can ask for or approve a change to their own salary."


class SamePerson(Conflict):
    code = "SAME_PERSON"
    default_message = "A second person must do this step."


class OwnPaymentMethod(PermissionDenied):
    code = "OWN_PAYMENT_METHOD"
    default_message = "Nobody can ask for or approve a change to their own payment method."


class RunNotFinalized(Conflict):
    code = "RUN_NOT_FINALIZED"
    default_message = "Finalize the payroll run before making a payment file."
