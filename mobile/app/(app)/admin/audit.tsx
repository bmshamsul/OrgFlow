import { Guard } from "../../../src/admin/Guard";
import { AuditLog } from "../../../src/admin/Audit";

export default function Route() {
  return (
    <Guard permission="audit.log.view">
      <AuditLog />
    </Guard>
  );
}
