import { Allow } from "../../../src/admin/Guard";
import { hrAccess } from "../../../src/hr/access";
import { FieldSettings } from "../../../src/hr/FieldSettings";
import { useSession } from "../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  return (
    <Allow when={hrAccess(me).manageFields}>
      <FieldSettings />
    </Allow>
  );
}
