import { Allow } from "../../../src/admin/Guard";
import { useSession } from "../../../src/SessionContext";
import { workAccess } from "../../../src/work/access";
import { ProjectList } from "../../../src/work/Projects";

export default function Route() {
  const { me } = useSession();
  const access = workAccess(me);
  return (
    <Allow when={access.projects}>
      <ProjectList canCreate={access.projectsCreate} />
    </Allow>
  );
}
