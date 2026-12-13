import { useSessionManager } from "../src/SessionContext";
import { t } from "../src/strings";
import { Body, Button, Screen, Title } from "../src/ui";

/** The server supports none of this app's API versions (3a.7: app newer than server). */
export default function ServerIncompatible() {
  const manager = useSessionManager();
  return (
    <Screen>
      <Title>{t("incompatibleTitle")}</Title>
      <Body testID="server-too-old">{t("incompatibleBody")}</Body>
      <Button
        label={t("changeServer")}
        kind="secondary"
        onPress={() => void manager.changeServer()}
      />
    </Screen>
  );
}
