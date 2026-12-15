import { Allow } from "../../../src/admin/Guard";
import { hrAccess } from "../../../src/hr/access";
import { TemplateList } from "../../../src/hr/Templates";
import { useSession } from "../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  const access = hrAccess(me);
  return (
    <Allow when={access.manageFields || access.viewOnboarding}>
      <TemplateList canManage={access.manageFields} />
    </Allow>
  );
}
