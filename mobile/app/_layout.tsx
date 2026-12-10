import { client } from "@orgflow/api-client";
import { Stack } from "expo-router";

// P1-A development wiring only. The documented server-URL entry and validation arrive in P1-I.
const devApiUrl = process.env.EXPO_PUBLIC_API_URL;
if (devApiUrl) client.setConfig({ baseUrl: devApiUrl });

export default function RootLayout() {
  return <Stack screenOptions={{ title: "OrgFlow" }} />;
}
