import { Guard } from "../../../../src/admin/Guard";
import { UserDetail } from "../../../../src/admin/Users";

export default function Route() {
  return (
    <Guard permission="accounts.user.view">
      <UserDetail />
    </Guard>
  );
}
