import { t } from "../src/strings";
import { Body, Screen, Title } from "../src/ui";

/** 426 ``APP_UPDATE_REQUIRED`` or ``minimum_app_version`` above this app (3a.7). */
export default function UpdateRequired() {
  return (
    <Screen>
      <Title>{t("updateTitle")}</Title>
      <Body testID="update-required">{t("updateBody")}</Body>
    </Screen>
  );
}
