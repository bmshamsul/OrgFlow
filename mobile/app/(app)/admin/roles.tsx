import { Guard } from "../../../src/admin/Guard";
import { RoleList } from "../../../src/admin/Roles";

export default function Route() {
  return (
    <Guard permission="accounts.role.view">
      <RoleList />
    </Guard>
  );
}
