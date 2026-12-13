import { organizationGet, type Organization } from "@orgflow/api-client";
import { useEffect, useState } from "react";

import { t } from "../../src/strings";
import { Body, Loading, Row, Screen, Title } from "../../src/ui";

/** Organization profile and settings, read-only (ORG-01, ORG-02 are edited on the web). */
export default function OrganizationScreen() {
  const [organization, setOrganization] = useState<Organization | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    organizationGet()
      .then((result) => {
        if (!active) return;
        if (result.data) setOrganization(result.data);
        else setFailed(true);
      })
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, []);

  if (failed) {
    return (
      <Screen>
        <Body testID="organization-missing">{t("notFound")}</Body>
      </Screen>
    );
  }
  if (!organization) return <Loading />;
  return (
    <Screen>
      <Title>{organization.name}</Title>
      <Row label={t("legalName")} value={organization.legal_name} />
      <Row label={t("workEmail")} value={organization.email} />
      <Row label={t("phone")} value={organization.phone} />
      <Row label={t("address")} value={organization.address} />
      <Row label={t("website")} value={organization.website} />
      <Row label={t("country")} value={organization.country} />
      <Row label={t("baseCurrency")} value={organization.base_currency} />
      <Row label={t("timezone")} value={organization.timezone} />
      <Row label={t("weeklyOffDays")} value={organization.weekly_off_days.join(", ")} />
    </Screen>
  );
}
