-- OrgFlow database grants. Run as the database owner after each upgrade's migrations:
--   psql -X -v ON_ERROR_STOP=1 -v app_role=orgflow_app -d orgflow -f deploy/db-grants.sql
-- The migrator role (orgflow_migrator) owns the schema and runs DDL; the runtime role gets DML only.
-- Migrations apply the same rules (modules.0001, audit.0002); this file restates them for servers
-- and is safe to run repeatedly.

\if :{?app_role}
\else
  \set app_role orgflow_app
\endif

GRANT CONNECT ON DATABASE :"DBNAME" TO :"app_role";
GRANT USAGE ON SCHEMA public TO :"app_role";
REVOKE CREATE ON SCHEMA public FROM :"app_role";

-- DML on application tables and sequences, now and for tables the migrator creates later.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO :"app_role";
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO :"app_role";
ALTER DEFAULT PRIVILEGES FOR ROLE orgflow_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO :"app_role";
ALTER DEFAULT PRIVILEGES FOR ROLE orgflow_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO :"app_role";

-- Shared cache table (modules.0004): throttle counters, read and written by every worker.
GRANT SELECT, INSERT, UPDATE, DELETE ON orgflow_cache TO :"app_role";

-- Append-only audit (BR-96): SELECT and INSERT only.
REVOKE UPDATE, DELETE, TRUNCATE ON audit_auditentry FROM :"app_role";
GRANT SELECT, INSERT ON audit_auditentry TO :"app_role";

-- Append-only login history (USR-07): SELECT and INSERT only.
REVOKE UPDATE, DELETE, TRUNCATE ON accounts_loginevent FROM :"app_role";
GRANT SELECT, INSERT ON accounts_loginevent TO :"app_role";

-- Approval history is permanent (BR-62): no deletes of requests or steps, append-only comments.
REVOKE DELETE, TRUNCATE ON approvals_approvalrequest FROM :"app_role";
REVOKE DELETE, TRUNCATE ON approvals_approvalstep FROM :"app_role";
REVOKE UPDATE, DELETE, TRUNCATE ON approvals_approvalcomment FROM :"app_role";
GRANT SELECT, INSERT ON approvals_approvalcomment TO :"app_role";

-- Append-only leave ledger: a balance is explained by its entries.
REVOKE UPDATE, DELETE, TRUNCATE ON leave_leaveledgerentry FROM :"app_role";
GRANT SELECT, INSERT ON leave_leaveledgerentry TO :"app_role";

-- Finance: payments, advance repayments and budget revisions are append-only; what was paid and
-- what an allocation used to be is explained by these rows.
REVOKE UPDATE, DELETE, TRUNCATE ON finance_reimbursement FROM :"app_role";
GRANT SELECT, INSERT ON finance_reimbursement TO :"app_role";
REVOKE UPDATE, DELETE, TRUNCATE ON finance_reimbursementline FROM :"app_role";
GRANT SELECT, INSERT ON finance_reimbursementline TO :"app_role";
REVOKE UPDATE, DELETE, TRUNCATE ON finance_advancerepayment FROM :"app_role";
GRANT SELECT, INSERT ON finance_advancerepayment TO :"app_role";
REVOKE UPDATE, DELETE, TRUNCATE ON finance_budgetrevision FROM :"app_role";
GRANT SELECT, INSERT ON finance_budgetrevision TO :"app_role";
REVOKE UPDATE, DELETE, TRUNCATE ON printing_printdesignversion FROM :"app_role";
GRANT SELECT, INSERT ON printing_printdesignversion TO :"app_role";

-- Sales: invoice payments (a mistake is a reversing entry) and party notes are append-only.
REVOKE UPDATE, DELETE, TRUNCATE ON sales_invoicepayment FROM :"app_role";
GRANT SELECT, INSERT ON sales_invoicepayment TO :"app_role";
REVOKE UPDATE, DELETE, TRUNCATE ON sales_partynote FROM :"app_role";
GRANT SELECT, INSERT ON sales_partynote TO :"app_role";

-- Phase 7: who read and acknowledged an announcement, what a message said before an edit and the
-- uploaded versions of a document are records: read and add only.
REVOKE UPDATE, DELETE, TRUNCATE ON announcements_announcementread FROM :"app_role";
GRANT SELECT, INSERT ON announcements_announcementread TO :"app_role";
REVOKE UPDATE, DELETE, TRUNCATE ON announcements_announcementacknowledgement FROM :"app_role";
GRANT SELECT, INSERT ON announcements_announcementacknowledgement TO :"app_role";
REVOKE UPDATE, DELETE, TRUNCATE ON messaging_messageedit FROM :"app_role";
GRANT SELECT, INSERT ON messaging_messageedit TO :"app_role";
REVOKE UPDATE, DELETE, TRUNCATE ON documents_documentversion FROM :"app_role";
GRANT SELECT, INSERT ON documents_documentversion TO :"app_role";

-- Phase 2 (HR): notes about employees are never edited or deleted.
REVOKE UPDATE, DELETE, TRUNCATE ON hr_employeenote FROM :"app_role";
GRANT SELECT, INSERT ON hr_employeenote TO :"app_role";

-- Performance reviews: a submitted step (self review, manager review, sign-off, acknowledgement)
-- is never edited or deleted.
REVOKE UPDATE, DELETE, TRUNCATE ON performance_reviewsubmission FROM :"app_role";
GRANT SELECT, INSERT ON performance_reviewsubmission TO :"app_role";

-- Training: the history of an enrolment (enrolled, waitlisted, promoted, attendance, outcome,
-- cancelled) is never edited or deleted.
REVOKE UPDATE, DELETE, TRUNCATE ON training_enrolmentevent FROM :"app_role";
GRANT SELECT, INSERT ON training_enrolmentevent TO :"app_role";

-- Attendance records and corrections are facts (BR-41): never deleted. A record is closed by its
-- check-out or automatically, so updates stay allowed.
REVOKE DELETE, TRUNCATE ON attendance_attendancerecord FROM :"app_role";
REVOKE DELETE, TRUNCATE ON attendance_attendancecorrection FROM :"app_role";
