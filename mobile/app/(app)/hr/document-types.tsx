import { Allow } from "../../../src/admin/Guard";
import { hrAccess } from "../../../src/hr/access";
import { DocumentTypeSettings } from "../../../src/hr/DocumentTypes";
import { useSession } from "../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  return (
    <Allow when={hrAccess(me).manageFields}>
      <DocumentTypeSettings />
    </Allow>
  );
}
