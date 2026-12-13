import { router } from "expo-router";

import { sectionsFor } from "../../src/navigation";
import { useSession } from "../../src/SessionContext";
import { t } from "../../src/strings";
import { Body, Button, Screen, Title } from "../../src/ui";

export default function Home() {
  const { me } = useSession();
  const name = me?.employee?.full_name || me?.user.display_name || me?.user.email || "";
  const sections = sectionsFor(me);
  return (
    <Screen>
      <Title>{t("hello", { name })}</Title>
      {me?.organization ? <Body>{me.organization.name}</Body> : null}
      {sections.every((s) => s.key === "profile" || s.key === "server" || s.key === "structure") ? (
        <Body testID="no-sections">{t("noSections")}</Body>
      ) : null}
      {sections.map((section) => (
        <Button
          key={section.key}
          label={t(section.label)}
          kind={section.key === "directory" ? "primary" : "secondary"}
          onPress={() => router.push(section.href)}
          testID={`section-${section.key}`}
        />
      ))}
    </Screen>
  );
}
