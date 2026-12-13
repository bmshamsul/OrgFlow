import { branchesGet, type Branch } from "@orgflow/api-client";
import { Hash, MapPin, Phone, Store } from "lucide-react-native";
import { useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";

import { PeopleList } from "../../../src/PeopleList";
import { accessFor } from "../../../src/navigation";
import { countryName, useReferenceData } from "../../../src/referenceData";
import { useSession } from "../../../src/SessionContext";
import { t } from "../../../src/strings";
import {
  Chip,
  EmptyState,
  ListGroup,
  ListRow,
  Notice,
  PageHeader,
  Screen,
  SectionCard,
  Skeleton,
  StatusPill,
} from "../../../src/ui";

/** A branch: its address and the people placed there. */
export default function BranchPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <BranchView key={String(id)} id={String(id)} />;
}

function BranchView({ id }: { id: string }) {
  const { me } = useSession();
  const access = accessFor(me);
  const reference = useReferenceData();
  const [branch, setBranch] = useState<Branch | null>(null);
  const [missing, setMissing] = useState(false);
  const [people, setPeople] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    branchesGet({ path: { branch_id: id } })
      .then((result) => {
        if (!active) return;
        if (result.data) setBranch(result.data);
        else setMissing(true);
      })
      .catch(() => active && setMissing(true));
    return () => {
      active = false;
    };
  }, [id]);

  if (missing) {
    return (
      <Screen centered>
        <EmptyState icon={Store} title={t("notFound")} testID="branch-missing" />
      </Screen>
    );
  }
  if (!branch) {
    return (
      <Screen>
        <Skeleton height={48} />
        <Skeleton height={96} />
      </Screen>
    );
  }

  const place = [branch.city, countryName(reference, branch.country)].filter(Boolean).join(", ");
  const subtitle = [
    place,
    people !== null
      ? people === 1
        ? t("peopleCountOne")
        : t("peopleCount", { count: people })
      : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <Screen testID="branch-page">
      <PageHeader icon={Store} title={branch.name} subtitle={subtitle || undefined}>
        {branch.code ? <Chip label={branch.code} /> : null}
        {branch.is_active ? null : <StatusPill label={t("inactiveLabel")} tone="neutral" />}
      </PageHeader>

      {branch.address || branch.phone ? (
        <SectionCard padded={false}>
          <ListGroup>
            {branch.address ? (
              <ListRow icon={MapPin} title={t("address")} value={branch.address} />
            ) : null}
            {branch.phone ? <ListRow icon={Phone} title={t("phone")} value={branch.phone} /> : null}
            {branch.code ? (
              <ListRow icon={Hash} title={t("codeLabel")} value={branch.code} />
            ) : null}
          </ListGroup>
        </SectionCard>
      ) : null}

      {access.directory ? (
        <PeopleList filter={{ branch: branch.id }} testIDPrefix="branch" onCount={setPeople} />
      ) : (
        <Notice>{t("peopleHidden")}</Notice>
      )}
    </Screen>
  );
}
