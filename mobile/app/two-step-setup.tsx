import { ForcedTwoStepSetup } from "../src/screens/TwoStep";

/** Required setup of two-step sign-in (the organization asks for it): nothing else until done. */
export default function TwoStepSetupRequired() {
  return <ForcedTwoStepSetup />;
}
