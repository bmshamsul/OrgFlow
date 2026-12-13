import { Stack } from "expo-router";

import { SessionProvider, useSession } from "../src/SessionContext";
import { t } from "../src/strings";

function RootNavigator() {
  const { phase } = useSession();
  return (
    <Stack screenOptions={{ headerTitle: t("appName") }}>
      <Stack.Protected guard={phase === "loading"}>
        <Stack.Screen name="index" options={{ headerShown: false }} />
      </Stack.Protected>
      <Stack.Protected guard={phase === "signed_out"}>
        <Stack.Screen name="login" options={{ title: t("signInTitle") }} />
      </Stack.Protected>
      <Stack.Protected guard={phase === "no_server"}>
        <Stack.Screen name="connect" options={{ title: t("connectTitle") }} />
      </Stack.Protected>
      <Stack.Protected guard={phase === "password_change"}>
        <Stack.Screen name="change-password" options={{ title: t("changePasswordTitle") }} />
      </Stack.Protected>
      <Stack.Protected guard={phase === "update_required"}>
        <Stack.Screen name="update-required" options={{ title: t("updateTitle") }} />
      </Stack.Protected>
      <Stack.Protected guard={phase === "server_too_old"}>
        <Stack.Screen name="server-incompatible" options={{ title: t("incompatibleTitle") }} />
      </Stack.Protected>
      <Stack.Protected guard={phase === "ready"}>
        <Stack.Screen name="(app)" options={{ headerShown: false }} />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <SessionProvider>
      <RootNavigator />
    </SessionProvider>
  );
}
