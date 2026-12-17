import { Allow } from "../../../../src/admin/Guard";
import { salesAccess } from "../../../../src/sales/access";
import { DocumentEditor } from "../../../../src/sales/Editor";
import { useSession } from "../../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  return (
    <Allow when={salesAccess(me).invoicesManage}>
      <DocumentEditor kind="invoice" />
    </Allow>
  );
}
