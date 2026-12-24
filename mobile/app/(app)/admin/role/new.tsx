import { DiscardGuard } from "../../../../src/ui/DiscardGuard";
import { Guard } from "../../../../src/admin/Guard";
import { RoleEditor } from "../../../../src/admin/Roles";

function RouteBody() {
  return (
    <Guard permission="accounts.role.manage">
      <RoleEditor creating />
    </Guard>
  );
}

export default function Route() {
  return (
    <DiscardGuard>
      <RouteBody />
    </DiscardGuard>
  );
}
