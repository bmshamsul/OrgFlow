import { Allow } from "../../../../src/admin/Guard";
import { useSession } from "../../../../src/SessionContext";
import { trainingAccess } from "../../../../src/training/access";
import { SessionScreen } from "../../../../src/training/Training";

export default function Route() {
  const { me } = useSession();
  return (
    <Allow when={trainingAccess(me).mine}>
      <SessionScreen />
    </Allow>
  );
}
