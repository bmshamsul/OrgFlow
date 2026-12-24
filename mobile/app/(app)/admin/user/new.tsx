import { DiscardGuard } from "../../../../src/ui/DiscardGuard";
import { Guard } from "../../../../src/admin/Guard";
import { UserCreate } from "../../../../src/admin/Users";

function RouteBody() {
  return (
    <Guard permission="accounts.user.create">
      <UserCreate />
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
