import { Allow } from "../../src/admin/Guard";
import { notificationsOn } from "../../src/features";
import { NotificationsScreen } from "../../src/notifications/Notifications";
import { useSession } from "../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  return (
    <Allow when={notificationsOn(me)}>
      <NotificationsScreen />
    </Allow>
  );
}
