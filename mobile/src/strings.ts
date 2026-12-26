import { accessEn } from "./strings.access";
import { adminEn } from "./strings.admin";
import { attendanceEn } from "./strings.attendance";
import { commEn } from "./strings.comm";
import { overviewEn } from "./strings.overview";
import { reportsEn } from "./strings.reports";
import { financeEn } from "./strings.finance";
import { offboardingEn } from "./strings.offboarding";
import { salesEn } from "./strings.sales";
import { viewerEn } from "./strings.viewer";
import { hrEn } from "./strings.hr";
import { leaveEn } from "./strings.leave";
import { jobsEn } from "./strings.jobs";
import { manageEn } from "./strings.manage";
import { payfileEn } from "./strings.payfile";
import { payrollEn } from "./strings.payroll";
import { pushEn } from "./strings.push";
import { twoStepEn } from "./strings.twostep";
import { workEn } from "./strings.work";
import { perfEn } from "./strings.perf";
import { trainingEn } from "./strings.training";
import { recruitEn } from "./strings.recruit";

/**
 * User-facing strings (coding-standards.md 4: an i18n layer from the start; DR-12: English first).
 * Add a language by adding a dictionary with the same keys.
 */
const base = {
  appName: "OrgFlow",
  loading: "Loading…",
  retry: "Try again",
  cancel: "Cancel",
  discardTitle: "Discard changes?",
  discardBody: "What you entered here has not been saved.",
  discardKeep: "Keep editing",
  discardConfirm: "Discard",
  enterEmail: "Enter your email.",
  enterPassword: "Enter your password.",
  enterCode: "Enter the code.",
  missingName: "Enter a name.",
  missingTitle: "Enter a title.",
  missingNote: "Write the note first.",
  missingFile: "Choose a file first.",
  missingDate: "Choose a date.",
  missingEmailAddress: "Enter an email address.",
  missingAccessLevel: "Choose an access level.",
  missingChoice: "Choose one first.",
  missingMembers: "Add at least one member.",
  missingAudience: "Choose who it is for.",
  missingBody: "Write the text first.",
  missingPerson: "Choose a person.",
  missingKind: "Choose a type first.",
  missingCategory: "Choose a category.",
  missingClaim: "Choose a claim first.",
  missingOption: "Type the choice first.",
  missingDepartment: "Choose a department.",
  missingDates: "Check the dates and the days first.",
  enterSixDigitCode: "Enter the 6-digit code.",
  enterCurrentPassword: "Enter your current password.",
  enterNewPassword: "Enter a new password.",
  enterRepeatPassword: "Repeat the new password.",
  // connect
  connectTitle: "Connect to your organization",
  connectHelp:
    "Enter the server address your organization gave you, or open the invite link they sent.",
  serverAddress: "Server address",
  check: "Continue",
  checking: "Checking the server…",
  confirmTitle: "Confirm the server",
  confirmBody:
    "You are connecting to {host}. Only continue if your organization gave you this address.",
  confirm: "Connect",
  changeAddress: "Use a different address",
  "url.empty": "Enter a server address.",
  "url.invalid": "This is not a valid server address.",
  "url.insecure": "The address must start with https://.",
  "url.credentials": "The address must not contain a user name or password.",
  "url.path": "Enter only the server address, without a path.",
  "discovery.unreachable":
    "Could not reach the server securely. Check the address and your connection.",
  "discovery.not_orgflow": "This address is not an OrgFlow server.",
  "discovery.insecure_redirect": "The server redirected to a different or insecure address.",
  // login
  signInTitle: "Sign in",
  signInTo: "Sign in to {host}",
  email: "Email",
  password: "Password",
  signIn: "Sign in",
  signingIn: "Signing in…",
  changeServer: "Change server",
  useDifferentServer: "Use a different server",
  invalidCredentials: "The email or password is not correct.",
  rateLimited: "Too many attempts. Wait {seconds} seconds and try again.",
  signInFailed: "Could not sign in. Try again.",
  revokedNotice: "Your session has ended. Sign in again.",
  expiredNotice: "You were signed out. Sign in again.",
  unreachableNotice: "The server cannot be reached right now.",
  // password
  changePasswordTitle: "Choose a new password",
  changePasswordRequired: "You must choose a new password before continuing.",
  currentPassword: "Current password",
  newPassword: "New password (at least 12 characters)",
  confirmPassword: "Repeat the new password",
  passwordMismatch: "The new passwords do not match.",
  save: "Save",
  saving: "Saving…",
  passwordChanged: "Your password was changed.",
  // update / incompatible
  updateTitle: "Update required",
  updateBody:
    "This version of the app is no longer supported by your organization's server. Install the latest version to continue.",
  incompatibleTitle: "Server upgrade required",
  incompatibleBody:
    "Your organization's server is older than this app supports. Ask your administrator to upgrade the server.",
  // navigation and shared controls
  tabHome: "Home",
  tabPeople: "People",
  tabMe: "Me",
  employeeTitle: "Profile",
  joined: "Joined",
  inactiveLabel: "Inactive",
  showPassword: "Show password",
  hidePassword: "Hide password",
  goodMorning: "Good morning, {name}",
  goodAfternoon: "Good afternoon, {name}",
  goodEvening: "Good evening, {name}",
  you: "You",
  hmAboutMe: "About me",
  hmAccountEntry: "My account",
  hmReportsTo: "Reports to",
  hmEmployeeCode: "Employee code",
  hmDepartment: "Department",
  hmBranch: "Branch",
  hmTimeOff: "Time off",
  hmTodos: "My to-dos",
  hmTodosEmptyTitle: "You are all caught up",
  hmTodosEmptyBody: "Nothing is waiting for you right now.",
  hmTodoApprovals: "Approvals waiting for you",
  hmTodoTasksToday: "Tasks due today",
  hmTodoTasksOverdue: "Overdue tasks",
  hmTodoAnnouncements: "Unread announcements",
  hmTodoMessages: "Unread messages",
  hmProfileCode: "Code {code}",
  hmProfileReportsTo: "Reports to {name}",
  reportsTo: "Reports to",
  yourTeam: "Your team",
  yourTeamEmpty: "No one reports to you yet.",
  organizationFacts: "Organization",
  shortcuts: "Shortcuts",
  findPeople: "Find a colleague",
  findPeopleHint: "Search the employee directory",
  viewStructure: "Departments and branches",
  viewStructureHint: "See how the organization is arranged",
  openMyAccount: "My account",
  openMyAccountHint: "Password, sign-in and server",
  noEmployeeLinked: "Your account is not linked to an employee record.",
  peopleEmptyTitle: "No people found",
  peopleEmptyBody: "Try a different name, code or job title.",
  peopleCount: "{count} people",
  peopleCountOne: "1 person",
  call: "Call",
  workDetails: "Work details",
  noActionApp: "No app is available for this action.",
  aboutOrganization: "About",
  departmentsEmpty: "No departments yet.",
  branchesEmpty: "No branches yet.",
  expand: "Expand {name}",
  collapse: "Collapse {name}",
  subDepartments: "{count} sub-departments",
  subDepartmentsOne: "1 sub-department",
  active: "Active",
  security: "Security",
  server: "Server",
  me: "Me",
  signOutEverywhereHint: "Ends the session on every phone and browser",
  // home
  hello: "Hello, {name}",
  directory: "Employee directory",
  profile: "Profile and settings",
  serverInfo: "Server information",
  noSections: "No sections are available to your account yet. Ask your administrator for access.",
  // directory
  search: "Search people",
  clearSearch: "Clear search",
  noResults: "No employees found.",
  loadMore: "Load more",
  loadFailed: "Could not load. Try again.",
  department: "Department",
  branch: "Branch",
  manager: "Manager",
  jobTitle: "Job title",
  workEmail: "Work email",
  workPhone: "Work phone",
  employeeCode: "Employee code",
  status: "Status",
  notFound: "Not found or not available to you.",
  // profile
  account: "Account",
  linkedEmployee: "Linked employee",
  none: "None",
  roles: "Roles",
  changePassword: "Change password",
  signOut: "Sign out",
  signOutEverywhere: "Sign out on all devices",
  organization: "Organization",
  // organization and structure (read-only)
  structure: "Departments and branches",
  factPeople: "People",
  departments: "Departments",
  branches: "Branches",
  inactive: "inactive",
  legalName: "Legal name",
  phone: "Phone",
  address: "Address",
  website: "Website",
  country: "Country",
  city: "City",
  baseCurrency: "Base currency",
  timezone: "Time zone",
  weeklyOffDays: "Weekly days off",
  directReports: "Direct reports",
  noDirectReports: "No direct reports you can see.",
  // password reset by email (DR-18 a: only when the server has email)
  forgotPassword: "Email me a reset link",
  resetSent: "If an account exists for this address, an email with a reset link is on its way.",
  enterEmailFirst: "Enter your email address first.",
  // dashboard, org chart, pickers, department and branch pages (revision 2)
  close: "Close",
  noMatches: "No matches.",
  keepTyping: "Keep typing to narrow the list ({more} more).",
  allDepartments: "All departments",
  allBranches: "All branches",
  searchDepartments: "Search departments",
  searchBranches: "Search branches",
  clearFilters: "Clear filters",
  orgChart: "Org chart",
  orgChartHint: "See who reports to whom",
  showMyPlace: "Show my place",
  placeUnavailable: "Your place is not available in this chart.",
  reportsCount: "{count} reports",
  reportsCountOne: "1 report",
  showReports: "Show reports of {name}",
  hideReports: "Hide reports of {name}",
  orgChartEmpty: "No one is at the top of the chart yet.",
  showingSome: "Showing {shown} of {count}.",
  headcount: "Headcount",
  newThisMonth: "New this month",
  leftLast90: "Left in 90 days",
  headcountByDepartment: "Headcount by department",
  others: "Others",
  noDepartment: "No department",
  newHires: "New hires",
  newHiresBy: "New hires per month, last 12 months. {values}",
  newHiresTotal: "{count} in the last 12 months",
  upcomingAnniversaries: "Upcoming anniversaries",
  noAnniversaries: "No work anniversaries in the next 30 days.",
  yearsOne: "1 year",
  years: "{count} years",
  summaryFailed: "Could not load the workforce numbers. Check your connection and try again.",
  tabJob: "Job",
  tabContact: "Contact",
  contactInformation: "Contact information",
  jobSection: "Job",
  reportingLine: "Reporting line",
  directReportsCount: "Direct reports ({count})",
  statusLabel: "Status",
  departmentHead: "Head",
  subDepartmentsTitle: "Sub-departments",
  partOf: "Part of",
  peopleHeading: "People ({count})",
  peopleNone: "No one is assigned here yet.",
  departmentTitle: "Department",
  branchTitle: "Branch",
  orgChartTitle: "Org chart",
  codeLabel: "Code",
  cityLabel: "City",
  countryLabel: "Country",
  parentDepartment: "Parent department",
  peopleHidden: "The people list is not available to your account.",
  // server
  serverAddressLabel: "Address",
  serverVersion: "Server version",
  appVersion: "App version",
  apiVersions: "API versions",
} as const;

export { base as baseEn };

const en = {
  ...base,
  ...adminEn,
  ...accessEn,
  ...manageEn,
  ...leaveEn,
  ...hrEn,
  ...attendanceEn,
  ...jobsEn,
  ...pushEn,
  ...twoStepEn,
  ...payrollEn,
  ...payfileEn,
  ...workEn,
  ...recruitEn,
  ...perfEn,
  ...trainingEn,
  ...financeEn,
  ...offboardingEn,
  ...salesEn,
  ...commEn,
  ...viewerEn,
  ...reportsEn,
  ...overviewEn,
} as const;

export type MessageKey = keyof typeof en;
const dictionaries: Record<string, Record<MessageKey, string>> = { en };
let language = "en";

export function setLanguage(code: string): void {
  language = code in dictionaries ? code : "en";
}

export function t(key: MessageKey, params: Record<string, string | number> = {}): string {
  const template = (dictionaries[language] ?? en)[key] ?? en[key];
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  );
}

export function hasMessage(key: string): key is MessageKey {
  return key in en;
}
