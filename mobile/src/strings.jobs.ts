/** Strings of background jobs (Phase 2, P2-E). Merged into strings.ts; a key must not repeat across
 * the dictionaries (manageUnits.test.ts checks). */
export const jobsEn = {
  jobsTitle: "Background jobs",
  jobsEmptyTitle: "No failed jobs",
  jobsEmptyBody: "Every background job finished or was skipped on purpose.",
  jobsRetry: "Try again",
  jobsRetried: "The job is queued again",
  jobsAttempts: "{attempts} of {max} tries",
  jobsFailedAt: "Failed {when}",
  "jobTask.approvals.reroute_unavailable": "Move approvals from people on leave",
  "jobTask.approvals.remind_waiting": "Remind approvers of waiting requests",
  "jobTask.attendance.auto_close": "Close check-ins left open",
  "jobTask.attendance.checkout_reminders": "Remind people to check out",
  "jobTask.files.purge_unlinked": "Remove unattached uploads",
  "jobTask.hr.onboarding_reminders": "Remind about onboarding tasks",
  "jobTask.hr.document_expiry_reminders": "Remind about expiring documents",
  "jobTask.jobs.prune": "Clear finished jobs",
} as const;
