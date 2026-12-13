import { Guard } from "../../../../src/admin/Guard";
import { RoleEditor } from "../../../../src/admin/Roles";

export default function Route() {
  return (
    <Guard permission="accounts.role.manage">
      <RoleEditor creating />
    </Guard>
  );
}
