import { Guard } from "../../../../src/admin/Guard";
import { UserCreate } from "../../../../src/admin/Users";

export default function Route() {
  return (
    <Guard permission="accounts.user.create">
      <UserCreate />
    </Guard>
  );
}
