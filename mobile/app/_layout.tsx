import {
  Figtree_400Regular,
  Figtree_500Medium,
  Figtree_600SemiBold,
  Figtree_700Bold,
  useFonts,
} from "@expo-google-fonts/figtree";
import { Stack } from "expo-router";
import { StatusBar } from "react-native";

import { SessionProvider, useSession } from "../src/SessionContext";
import { useTheme } from "../src/theme";
import { BrandedLoading } from "../src/ui";

function RootNavigator() {
  const { phase } = useSession();
  const theme = useTheme();
  return (
    <>
      <StatusBar barStyle={theme.dark ? "light-content" : "dark-content"} />
      <Stack
        screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.canvas } }}
      >
        <Stack.Protected guard={phase === "loading"}>
          <Stack.Screen name="index" />
        </Stack.Protected>
        <Stack.Protected guard={phase === "signed_out"}>
          <Stack.Screen name="login" />
        </Stack.Protected>
        <Stack.Protected guard={phase === "no_server"}>
          <Stack.Screen name="connect" />
        </Stack.Protected>
        <Stack.Protected guard={phase === "password_change"}>
          <Stack.Screen name="change-password" />
        </Stack.Protected>
        <Stack.Protected guard={phase === "two_step_setup"}>
          <Stack.Screen name="two-step-setup" />
        </Stack.Protected>
        <Stack.Protected guard={phase === "update_required"}>
          <Stack.Screen name="update-required" />
        </Stack.Protected>
        <Stack.Protected guard={phase === "server_too_old"}>
          <Stack.Screen name="server-incompatible" />
        </Stack.Protected>
        <Stack.Protected guard={phase === "ready"}>
          <Stack.Screen name="(app)" />
        </Stack.Protected>
      </Stack>
    </>
  );
}

export default function RootLayout() {
  const [loaded, failed] = useFonts({
    Figtree_400Regular,
    Figtree_500Medium,
    Figtree_600SemiBold,
    Figtree_700Bold,
  });
  // A font that fails to load falls back to the system font; the app must still open.
  if (!loaded && !failed) return <BrandedLoading />;
  return (
    <SessionProvider>
      <RootNavigator />
    </SessionProvider>
  );
}
