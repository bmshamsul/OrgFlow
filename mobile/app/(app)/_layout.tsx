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
        headerTitleStyle: { fontFamily: fonts.semibold, fontSize: 18, color: theme.text },
        headerShadowVisible: false,
        contentStyle: { backgroundColor: theme.canvas },
      }}
    >
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="employee/[id]" options={{ title: t("employeeTitle") }} />
      <Stack.Screen name="password" options={{ title: t("changePassword") }} />
    </Stack>
  );
}
