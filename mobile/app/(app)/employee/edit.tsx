import { DiscardGuard } from "../../../src/ui/DiscardGuard";
import EmployeeEdit from "../../../src/admin/EmployeeEdit";

function EditEmployeeBody() {
  return <EmployeeEdit />;
}

export default function EditEmployee() {
  return (
    <DiscardGuard>
      <EditEmployeeBody />
    </DiscardGuard>
  );
}
