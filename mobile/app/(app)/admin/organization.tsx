import { Guard } from "../../../src/admin/Guard";
import { OrganizationSettings } from "../../../src/admin/OrganizationSettings";

export default function Route() {
  return (
    <Guard permission="organization.profile.view">
      <OrganizationSettings />
    </Guard>
  );
}
