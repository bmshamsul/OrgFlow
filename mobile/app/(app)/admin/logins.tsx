import { Guard } from "../../../src/admin/Guard";
import { LoginHistory } from "../../../src/admin/Audit";

export default function Route() {
  return (
    <Guard permission="audit.login_history.view">
      <LoginHistory />
    </Guard>
  );
}
