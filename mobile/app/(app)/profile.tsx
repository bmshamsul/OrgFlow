import { router } from "expo-router";

import { useSession, useSessionManager } from "../../src/SessionContext";
import { t } from "../../src/strings";
import { Button, Row, Screen, Title } from "../../src/ui";

export default function Profile() {
  const manager = useSessionManager();
  const { me } = useSession();
  return (
    <Screen>
      <Title>{t("account")}</Title>
      <Row label={t("email")} value={me?.user.email} />
      <Row
        label={t("linkedEmployee")}
        value={me?.employee ? `${me.employee.full_name} (${me.employee.employee_code})` : t("none")}
      />
      <Row label={t("roles")} value={me?.roles.map((r) => r.name).join(", ") || t("none")} />
      <Row label={t("organization")} value={me?.organization?.name} />
      <Button
        label={t("changePassword")}
        kind="secondary"
        onPress={() => router.push("/password")}
        testID="open-password"
      />
      <Button
        label={t("signOut")}
        kind="danger"
        onPress={() => void manager.logout()}
        testID="sign-out"
      />
      <Button
        label={t("signOutEverywhere")}
        kind="secondary"
        onPress={() => void manager.logout(true)}
        testID="sign-out-all"
      />
    </Screen>
  );
}
