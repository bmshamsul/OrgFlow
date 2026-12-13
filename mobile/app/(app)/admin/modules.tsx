import { Guard } from "../../../src/admin/Guard";
import { ModulesScreen } from "../../../src/admin/Modules";

export default function Route() {
  return (
    <Guard permission="modules.config.manage">
      <ModulesScreen />
    </Guard>
  );
}
