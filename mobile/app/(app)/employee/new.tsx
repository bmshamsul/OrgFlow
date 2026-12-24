import { DiscardGuard } from "../../../src/ui/DiscardGuard";
import EmployeeCreate from "../../../src/admin/EmployeeCreate";

function NewEmployeeBody() {
  return <EmployeeCreate />;
}

export default function NewEmployee() {
  return (
    <DiscardGuard>
      <NewEmployeeBody />
    </DiscardGuard>
  );
}
