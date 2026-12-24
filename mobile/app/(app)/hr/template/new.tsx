import { DiscardGuard } from "../../../../src/ui/DiscardGuard";
import { Allow } from "../../../../src/admin/Guard";
import { hrAccess } from "../../../../src/hr/access";
import { TemplateForm } from "../../../../src/hr/Templates";
import { useSession } from "../../../../src/SessionContext";

function RouteBody() {
  const { me } = useSession();
  return (
    <Allow when={hrAccess(me).manageFields}>
      <TemplateForm creating />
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
