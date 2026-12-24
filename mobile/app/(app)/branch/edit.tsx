import { DiscardGuard } from "../../../src/ui/DiscardGuard";
import { BranchEdit } from "../../../src/admin/StructureEdit";

function EditBranchBody() {
  return <BranchEdit />;
}

export default function EditBranch() {
  return (
    <DiscardGuard>
      <EditBranchBody />
    </DiscardGuard>
  );
}
