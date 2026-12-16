import { Allow } from "../../../src/admin/Guard";
import { useSession } from "../../../src/SessionContext";
import { workAccess } from "../../../src/work/access";
import { TaskDetail } from "../../../src/work/Tasks";

export default function Route() {
  const { me } = useSession();
  const access = workAccess(me);
  return (
    <Allow when={access.tasksMine || access.tasksTeam || access.projects}>
      <TaskDetail />
    </Allow>
  );
}
