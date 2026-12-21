import { Allow } from "../../../../src/admin/Guard";
import { financeAccess } from "../../../../src/finance/access";
import { BudgetDetail } from "../../../../src/finance/Budgets";
import { useSession } from "../../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  const access = financeAccess(me);
  return (
    <Allow when={access.budgetsView}>
      <BudgetDetail />
    </Allow>
  );
}
