import { Allow } from "../../../src/admin/Guard";
import { useSession } from "../../../src/SessionContext";
import { workAccess } from "../../../src/work/access";
import { ProjectDetail } from "../../../src/work/Projects";

export default function Route() {
  const { me } = useSession();
  return (
    <Allow when={workAccess(me).projects}>
      <ProjectDetail />
    </Allow>
  );
}
