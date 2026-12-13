import { PasswordForm } from "../src/screens/PasswordForm";

/** Forced password change (security-architecture.md 3a.5): nothing else is reachable until done. */
export default function ChangePassword() {
  return <PasswordForm forced />;
}
