import { DiscardGuard } from "../../../src/ui/DiscardGuard";
import { BranchCreate } from "../../../src/admin/StructureCreate";

function NewBranchBody() {
  return <BranchCreate />;
}

export default function NewBranch() {
  return (
    <DiscardGuard>
      <NewBranchBody />
    </DiscardGuard>
  );
}
