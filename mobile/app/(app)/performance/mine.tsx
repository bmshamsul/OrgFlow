import { Allow } from "../../../src/admin/Guard";
import { performanceAccess } from "../../../src/performance/access";
import { MyReviewsScreen } from "../../../src/performance/Performance";
import { useSession } from "../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  return (
    <Allow when={performanceAccess(me).mine}>
      <MyReviewsScreen />
    </Allow>
  );
}
