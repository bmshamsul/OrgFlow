import { Allow } from "../../../../src/admin/Guard";
import { useSession } from "../../../../src/SessionContext";
import { workAccess } from "../../../../src/work/access";
import { SubmissionDetail } from "../../../../src/work/Forms";

export default function Route() {
  const { me } = useSession();
  return (
    <Allow when={workAccess(me).formsRead}>
      <SubmissionDetail own={false} />
    </Allow>
  );
}
