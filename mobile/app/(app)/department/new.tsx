import { DiscardGuard } from "../../../src/ui/DiscardGuard";
import { DepartmentCreate } from "../../../src/admin/StructureCreate";

function NewDepartmentBody() {
  return <DepartmentCreate />;
}

export default function NewDepartment() {
  return (
    <DiscardGuard>
      <NewDepartmentBody />
    </DiscardGuard>
  );
}
