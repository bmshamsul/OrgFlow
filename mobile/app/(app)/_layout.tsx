import { Stack } from "expo-router";

import { t } from "../../src/strings";
import { fonts, useTheme } from "../../src/theme";

/** Signed-in stack: the tabs, with detail screens pushed above them (system back arrow). */
export default function SignedInLayout() {
  const theme = useTheme();
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: theme.surface },
        headerTintColor: theme.text,
        headerTitleStyle: { fontFamily: fonts.semibold, fontSize: 17, color: theme.text },
        headerShadowVisible: false,
        contentStyle: { backgroundColor: theme.canvas },
      }}
    >
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="employee/[id]" options={{ title: t("employeeTitle") }} />
      <Stack.Screen name="employee/new" options={{ title: t("newEmployee") }} />
      <Stack.Screen name="employee/edit" options={{ title: t("editEmployee") }} />
      <Stack.Screen name="department/new" options={{ title: t("newDepartment") }} />
      <Stack.Screen name="department/edit" options={{ title: t("editDepartment") }} />
      <Stack.Screen name="branch/new" options={{ title: t("newBranch") }} />
      <Stack.Screen name="branch/edit" options={{ title: t("editBranch") }} />
      <Stack.Screen name="org-chart" options={{ title: t("orgChartTitle") }} />
      <Stack.Screen name="department/[id]" options={{ title: t("departmentTitle") }} />
      <Stack.Screen name="branch/[id]" options={{ title: t("branchTitle") }} />
      <Stack.Screen name="admin/organization" options={{ title: t("adminOrganization") }} />
      <Stack.Screen name="admin/users" options={{ title: t("adminUsers") }} />
      <Stack.Screen name="admin/user/new" options={{ title: t("newUser") }} />
      <Stack.Screen name="admin/user/[id]" options={{ title: t("accountLabel") }} />
      <Stack.Screen name="admin/roles" options={{ title: t("adminAccessLevels") }} />
      <Stack.Screen name="admin/role/new" options={{ title: t("newRole") }} />
      <Stack.Screen name="admin/role/[id]" options={{ title: t("adminAccessLevels") }} />
      <Stack.Screen name="admin/modules" options={{ title: t("adminModules") }} />
      <Stack.Screen name="admin/audit" options={{ title: t("adminAudit") }} />
      <Stack.Screen name="admin/logins" options={{ title: t("adminLogins") }} />
      <Stack.Screen name="password" options={{ title: t("changePassword") }} />
    </Stack>
  );
}
