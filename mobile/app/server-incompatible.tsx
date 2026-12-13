import { ServerOff } from "lucide-react-native";

import { useSessionManager } from "../src/SessionContext";
import { t } from "../src/strings";
import { Button, EmptyState, Screen } from "../src/ui";

/** The server supports none of this app's API versions (3a.7: app newer than server). */
export default function ServerIncompatible() {
  const manager = useSessionManager();
  return (
    <Screen insetTop centered>
      <EmptyState
        icon={ServerOff}
        title={t("incompatibleTitle")}
        body={t("incompatibleBody")}
        testID="server-too-old"
      />
      <Button
        label={t("changeServer")}
        kind="outlined"
        onPress={() => void manager.changeServer()}
      />
    </Screen>
  );
}
