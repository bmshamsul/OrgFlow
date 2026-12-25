import { Allow } from "../../../../src/admin/Guard";
import { recruitmentAccess } from "../../../../src/recruitment/access";
import { ScorecardScreen } from "../../../../src/recruitment/Recruitment";
import { useSession } from "../../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  return (
    <Allow when={recruitmentAccess(me).interviews}>
      <ScorecardScreen />
    </Allow>
  );
}
