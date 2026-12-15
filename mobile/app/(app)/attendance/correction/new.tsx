import { Allow } from "../../../../src/admin/Guard";
import { attendanceAccess } from "../../../../src/features";
import { CorrectionForm } from "../../../../src/attendance/CorrectionForm";
import { useSession } from "../../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  const access = attendanceAccess(me);
  return (
    <Allow when={access.correct || access.manage || access.manageCorrections}>
      <CorrectionForm />
    </Allow>
  );
}
