import { DiscardGuard } from "../../../../src/ui/DiscardGuard";
import { Allow } from "../../../../src/admin/Guard";
import { financeAccess } from "../../../../src/finance/access";
import { BudgetForm } from "../../../../src/finance/Budgets";
import { useSession } from "../../../../src/SessionContext";

function RouteBody() {
  const { me } = useSession();
  const access = financeAccess(me);
  return (
    <Allow when={access.budgetsManage}>
      <BudgetForm />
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
