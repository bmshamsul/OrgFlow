import { CircleArrowUp } from "lucide-react-native";

import { t } from "../src/strings";
import { EmptyState, Screen } from "../src/ui";

/** 426 ``APP_UPDATE_REQUIRED`` or ``minimum_app_version`` above this app (3a.7). */
export default function UpdateRequired() {
  return (
    <Screen insetTop centered>
      <EmptyState
        icon={CircleArrowUp}
        title={t("updateTitle")}
        body={t("updateBody")}
        testID="update-required"
      />
    </Screen>
  );
}
