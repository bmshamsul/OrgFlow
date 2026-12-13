import { Guard } from "../../../src/admin/Guard";
import { UserList } from "../../../src/admin/Users";

export default function Route() {
  return (
    <Guard permission="accounts.user.view">
      <UserList />
    </Guard>
  );
}
