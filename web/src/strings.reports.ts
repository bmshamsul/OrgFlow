/** Strings of the Reports hub, the employee report and the department report. Keys: `rpt`. */
export const reportsStrings = {
  navReports: "Reports",
  rptHub: "Reports",
  rptHubDescription: "Every report you may open, from the modules that are switched on.",
  rptSearch: "Search reports",
  rptNone: "No reports for you yet",
  rptNoneBody:
    "Reports appear here when a module with reports is switched on and your access level includes them.",
  rptNoMatch: "No report matches your search",
  rptOpen: "Open {title}",
  rptCsv: "CSV",

  rptEmployees: "Employee report",
  rptEmployeesDescription:
    "Headcount, joiners and leavers for the people your access level covers.",
  rptEmpGroup: "Group by",
  rptEmpGroupDepartment: "Department",
  rptEmpGroupBranch: "Branch",
  rptEmpGroupJobTitle: "Job title",
  rptEmpGroupEmploymentType: "Employment type",
  rptEmpAllTypes: "All employment types",
  rptEmpJobTitle: "Job title",
  rptEmpPeriod:
    "Joiners and leavers are counted between the two dates. Headcount is the people who work here today.",
  rptHeadcount: "Headcount",
  rptJoiners: "Joiners",
  rptLeavers: "Leavers",
  rptEmpEmpty: "No people match",
  rptEmpEmptyBody: "Change the filters or the dates to see more.",

  rptDepartments: "Department report",
  rptDepartmentsDescription:
    "One department at a glance, from the modules that are switched on. Totals only; no person is listed.",
  rptDepartmentPick: "Choose a department",
  rptDepartmentPlaceholder: "Choose a department",
  rptDepartmentNone: "No department is open to you",
  rptDepartmentNoneBody: "Ask an administrator for the department report access level.",
  rptDepartmentIntro: "Choose a department to see its report.",
  rptDepartmentHead: "Head: {name}",
  rptDepartmentNoHead: "No head named",
  rptSubDepartments: "Includes its sub-departments.",
  rptSectionFailed: "Some figures are unavailable right now: {modules}.",
  rptOpenModuleReport: "Open the report",
  rptNotAvailable: "Not available",
  rptDays: "{n} days",
  rptDay: "1 day",
  rptDownloadFailed: "Could not download the CSV. Check your connection and try again.",
} as const;
