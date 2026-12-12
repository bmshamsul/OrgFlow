import { useSession, useSessionManager } from "../../src/SessionContext";
import { t } from "../../src/strings";
import { APP_VERSION } from "../../src/version";
import { Button, Row, Screen, Title } from "../../src/ui";

export default function ServerInfo() {
  const manager = useSessionManager();
  const { serverUrl, info } = useSession();
  return (
    <Screen>
      <Title>{t("serverInfo")}</Title>
      <Row label={t("serverAddressLabel")} value={serverUrl} />
      <Row label={t("serverVersion")} value={info?.server_version} />
      <Row label={t("apiVersions")} value={info?.supported_api_versions.join(", ")} />
      <Row label={t("appVersion")} value={APP_VERSION} />
      <Button
        label={t("changeServer")}
        kind="secondary"
        onPress={() => void manager.changeServer()}
        testID="leave-server"
      />
    </Screen>
  );
}
