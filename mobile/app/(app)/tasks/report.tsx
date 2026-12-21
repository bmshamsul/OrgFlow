import { Allow } from "../../../src/admin/Guard";
import { useSession } from "../../../src/SessionContext";
import { workAccess } from "../../../src/work/access";
import { TaskReport } from "../../../src/work/Tasks";

export default function Route() {
  const { me } = useSession();
  return (
    <Allow when={workAccess(me).tasksReport}>
      <TaskReport />
    </Allow>
  );
}
