import { Allow } from "../../../../src/admin/Guard";
import { featureOn } from "../../../../src/features";
import { ReviewScreen } from "../../../../src/performance/Performance";
import { useSession } from "../../../../src/SessionContext";
import { DiscardGuard } from "../../../../src/ui/DiscardGuard";

// Any signed-in person with an employee record may open a review (the server answers 404 for a
// stranger); the notification link of a reviewer lands here too.
function RouteBody() {
  const { me } = useSession();
  return (
    <Allow when={featureOn(me, "performance.cycles") && Boolean(me?.employee)}>
      <ReviewScreen />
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
