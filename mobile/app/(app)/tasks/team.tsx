import { Allow } from "../../../src/admin/Guard";
import { useSession } from "../../../src/SessionContext";
import { workAccess } from "../../../src/work/access";
import { TeamTasks } from "../../../src/work/Tasks";

export default function Route() {
  const { me } = useSession();
  return (
    <Allow when={workAccess(me).tasksTeam}>
      <TeamTasks />
    </Allow>
  );
}
