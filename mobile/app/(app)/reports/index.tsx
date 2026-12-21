import { Allow } from "../../../src/admin/Guard";
import { ReportsHub } from "../../../src/reports/Hub";
import { mayOpenReportsHub } from "../../../src/reports/model";
import { useSession } from "../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  return (
    <Allow when={mayOpenReportsHub(me)}>
      <ReportsHub />
    </Allow>
  );
}
