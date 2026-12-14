import { Allow } from "../../../../src/admin/Guard";
import { hrAccess } from "../../../../src/hr/access";
import { FieldForm } from "../../../../src/hr/FieldForm";
import { useSession } from "../../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  return (
    <Allow when={hrAccess(me).manageFields}>
      <FieldForm creating={false} />
    </Allow>
  );
}
