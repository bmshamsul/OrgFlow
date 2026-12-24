import { DiscardGuard } from "../../../../src/ui/DiscardGuard";
import { Allow } from "../../../../src/admin/Guard";
import { attendanceAccess } from "../../../../src/features";
import { CorrectionForm } from "../../../../src/attendance/CorrectionForm";
import { useSession } from "../../../../src/SessionContext";

function RouteBody() {
  const { me } = useSession();
  const access = attendanceAccess(me);
  return (
    <Allow when={access.correct || access.manage || access.manageCorrections}>
      <CorrectionForm />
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
