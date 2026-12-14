import { Allow } from "../../../../src/admin/Guard";
import { hrAccess } from "../../../../src/hr/access";
import { TemplateForm } from "../../../../src/hr/Templates";
import { useSession } from "../../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  return (
    <Allow when={hrAccess(me).manageFields}>
      <TemplateForm creating={false} />
    </Allow>
  );
}
