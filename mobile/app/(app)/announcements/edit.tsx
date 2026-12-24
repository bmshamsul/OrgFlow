import { DiscardGuard } from "../../../src/ui/DiscardGuard";
import { Allow } from "../../../src/admin/Guard";
import { commAccess } from "../../../src/comm/access";
import { AnnouncementEditor } from "../../../src/comm/Announcements";
import { useSession } from "../../../src/SessionContext";

function RouteBody() {
  const { me } = useSession();
  const access = commAccess(me);
  return (
    <Allow when={access.announcementsManage}>
      <AnnouncementEditor />
    </Allow>
  );
}

export default function Route() {
  return (
    <DiscardGuard>
      <RouteBody />
    </DiscardGuard>
  );
}
