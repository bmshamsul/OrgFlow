import { DiscardGuard } from "../../../../src/ui/DiscardGuard";
import { Allow } from "../../../../src/admin/Guard";
import { hrAccess } from "../../../../src/hr/access";
import { FieldForm } from "../../../../src/hr/FieldForm";
import { useSession } from "../../../../src/SessionContext";

function RouteBody() {
  const { me } = useSession();
  return (
    <Allow when={hrAccess(me).manageFields}>
      <FieldForm creating />
    </Allow>
  );
}

export default function Route() {
  return (
    <DiscardGuard>
      <RouteBody />
    </DiscardGuard>
  );
}
