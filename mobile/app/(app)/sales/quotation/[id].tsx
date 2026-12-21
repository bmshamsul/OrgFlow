import { Allow } from "../../../../src/admin/Guard";
import { salesAccess } from "../../../../src/sales/access";
import { QuotationDetail } from "../../../../src/sales/Documents";
import { useSession } from "../../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  const access = salesAccess(me);
  return (
    <Allow when={access.quotations}>
      <QuotationDetail />
    </Allow>
  );
}
