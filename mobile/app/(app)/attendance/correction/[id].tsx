import { Allow } from "../../../../src/admin/Guard";
import { attendanceAccess } from "../../../../src/features";
import { CorrectionDetail } from "../../../../src/attendance/CorrectionDetail";
import { useSession } from "../../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  const access = attendanceAccess(me);
  return (
    <Allow when={access.mine || access.teamCorrections}>
      <CorrectionDetail />
    </Allow>
  );
}
