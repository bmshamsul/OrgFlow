import { Stack } from "expo-router";

import { t } from "../../src/strings";

export default function SignedInLayout() {
  return (
    <Stack>
      <Stack.Screen name="index" options={{ title: t("appName") }} />
      <Stack.Screen name="directory/index" options={{ title: t("directory") }} />
      <Stack.Screen name="directory/[id]" options={{ title: t("directory") }} />
      <Stack.Screen name="organization" options={{ title: t("organization") }} />
      <Stack.Screen name="structure" options={{ title: t("structure") }} />
      <Stack.Screen name="profile" options={{ title: t("profile") }} />
      <Stack.Screen name="password" options={{ title: t("changePassword") }} />
      <Stack.Screen name="server" options={{ title: t("serverInfo") }} />
    </Stack>
  );
}
