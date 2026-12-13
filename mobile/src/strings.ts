/**
 * User-facing strings (coding-standards.md 4: an i18n layer from the start; DR-12: English first).
 * Add a language by adding a dictionary with the same keys.
 */
const en = {
  appName: "OrgFlow",
  loading: "Loading…",
  retry: "Try again",
  cancel: "Cancel",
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
  // home
  hello: "Hello, {name}",
  directory: "Employee directory",
  profile: "Profile and settings",
  serverInfo: "Server information",
  noSections: "No sections are available to your account yet. Ask your administrator for access.",
  // directory
  search: "Search by name, code or title",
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
  // server
  serverAddressLabel: "Address",
  serverVersion: "Server version",
  appVersion: "App version",
  apiVersions: "API versions",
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
