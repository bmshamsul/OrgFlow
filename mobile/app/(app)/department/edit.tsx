import { DiscardGuard } from "../../../src/ui/DiscardGuard";
import { DepartmentEdit } from "../../../src/admin/StructureEdit";

function EditDepartmentBody() {
  return <DepartmentEdit />;
}

export default function EditDepartment() {
  return (
    <DiscardGuard>
      <EditDepartmentBody />
    </DiscardGuard>
  );
}
