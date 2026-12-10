import { health } from "@orgflow/api-client";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";

export default function Home() {
  const [status, setStatus] = useState("Checking server…");
  useEffect(() => {
    health({ throwOnError: true })
      .then((result) => {
        const value = result.data?.status;
        setStatus(value ? `Server status: ${value}` : "Unexpected server response");
      })
      .catch(() => setStatus("Server not reachable"));
  }, []);
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
      <Text accessibilityRole="header">OrgFlow</Text>
      <Text testID="status">{status}</Text>
    </View>
  );
}
