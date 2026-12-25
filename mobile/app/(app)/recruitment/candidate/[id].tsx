import { Allow } from "../../../../src/admin/Guard";
import { recruitmentAccess } from "../../../../src/recruitment/access";
import { CandidateScreen } from "../../../../src/recruitment/Recruitment";
import { useSession } from "../../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  return (
    <Allow when={recruitmentAccess(me).candidates}>
      <CandidateScreen />
    </Allow>
  );
}
