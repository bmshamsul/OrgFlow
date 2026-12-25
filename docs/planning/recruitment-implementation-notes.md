# Recruitment: implementation notes, assumptions and open questions

Source: PO decision row 2026-12-25 08:40 (decision-register.md Part H). Built on `feature/orgflow-recruitment`. Test cases:
`docs/testing/test-cases-recruitment.md`. Nothing here is a PO decision; each item is Kiro's working assumption.

## What was built

* Optional module `recruitment` (requires People; HR optional): position requests on the approval engine (subject
  `recruitment.position_request`), job openings with a public link, a configurable pipeline per opening, candidates, interviews with
  scorecards, offers with a printable letter (print kind `recruitment.offer_letter`), hiring into People (and HR onboarding), the daily
  retention job `recruitment.remove_expired`, a public careers page and its three public API routes.
* Web: Recruitment menu group (position requests, openings with Details / Candidates board / Interviews / Settings tabs, candidates,
  candidate page, my interviews, recruitment settings) and the public pages `/careers` and `/careers/<link>`.
* Android: read-only openings and candidates for HR, an interviewer's interviews and scorecard, notification links; position requests are
  decided in the generic Approvals screens.

## Assumptions to confirm

1. **Permission names.** The registry requires `<module>.<resource>.<action>`, so the requested `recruitment.manage` and
   `recruitment.interview` are `recruitment.hiring.manage` and `recruitment.interview.conduct`. A fourth right,
   `recruitment.position.approve`, lets a person or access level be named as approver of position requests (the engine asks for it).
   `recruitment.hiring.manage` is organization-wide only and not in the Administrator baseline; the Owner holds it.
2. **Demo access levels.** HR Manager and HR Officer: `recruitment.hiring.manage`. Department Head: `recruitment.position.request` and
   `.approve` (department scope) and the interview right. Line Manager: the interview right (own).
3. **Hiring manager.** The employee on an opening (the requester of an approved position, or chosen by HR). If they also hold the
   interview right they see the candidates of that opening and the submitted scorecards; they get no other recruitment right.
4. **Scorecard visibility.** HR sees submitted scorecards in full and an unsubmitted one only as "not submitted yet". An interviewer
   sees their own always, and the others' submitted ones only after submitting their own.
5. **Interviewers see less than HR.** Name, cover note, CV, stage and their own interviews; never email, phone, source, history,
   rejection reason or offer.
6. **Hiring** needs an offer with a start date, `recruitment.hiring.manage` and `people.employee.create` at organization scope. The new
   employee gets the candidate's email and phone as the **personal** contact, the opening's department, office and title, the offer's
   start date as the joining date, and the opening's hiring manager as line manager. An employee with the same work or personal email
   blocks it (409) until HR links that record instead. HR onboarding starts when HR and its onboarding feature are on and a default
   template exists (`hr.interface.ensure_onboarding`, idempotent; the people subscriber now skips an employee who already has one).
7. **Public application rules.** One application per email and opening; a repeat, and a form with the hidden field `website` filled,
   are answered like a success and store nothing. Limits: 5 applications an hour per address (counted for every attempt, valid or
   not), 100 an hour per opening, 10 MB, one PDF or Word file sniffed by content, consent required. The address is the one nginx
   recorded (`X-Forwarded-For` is set to `$remote_addr`, never appended). nginx adds 30 requests a minute per address.
8. **The CV has no uploader.** `files.FileObject.uploaded_by` is now nullable and `files.interface.upload_public` stores a file for
   a purpose whose policy names `public_kinds` (only `recruitment.cv`: PDF and Word, 10 MB). Nobody downloads it except through the
   candidate's policy (HR, the interviewers of that candidate, the hiring manager).
9. **Careers page branding** is the organization's name only (no logo): the logo file is private to the print design.
10. **Retention.** Candidates rejected or withdrawn more than N months ago (default 12) lose name, contact details, cover note, notes,
    scores, offer and CV; the row stays anonymous and `RecruitmentSettings.removed_total` keeps the count for reports.
    "Withdrawn" is the box in the reject dialog. Hired candidates are not removed here (their record is the employee's).
11. **Calendar invitations are not sent.** Calendar has no provider for invitations (only holidays, leave and tasks), so an interview
    is a notification to the interviewers, not an event on their calendars.
12. **Notifications** go only to the responsible person: the approver (engine), the requester on the decision (engine), HR (the owner
    of the opening, else the organization-wide holders) when a position is approved, an application arrives or a scorecard is submitted,
    and the interviewers when an interview is scheduled, changed or cancelled. None carries a name or a salary.
13. **Deploy.** nginx gets a location for the apply route (11 MB body, rate limit) and one for the rest of `/api/v1/careers/`.

## Open for the PO

* Should an applicant get a confirmation email (only when SMTP is on)?
* Should the careers page show the office logo (a public logo file would need its own rule)?
* Should HR be able to bulk-reject or message candidates?
* Interview invitations on the calendar (needs a Calendar invitation provider).
