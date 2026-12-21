import { Allow } from "../../../src/admin/Guard";
import { commAccess } from "../../../src/comm/access";
import { AnnouncementEditor } from "../../../src/comm/Announcements";
import { useSession } from "../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  const access = commAccess(me);
  return (
    <Allow when={access.announcementsManage}>
      <AnnouncementEditor />
    </Allow>
  );
}
