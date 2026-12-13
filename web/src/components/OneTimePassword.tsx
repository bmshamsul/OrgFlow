import { Check, Copy } from "lucide-react";
import { useState } from "react";

import { t } from "../strings";
import { useToast } from "./Toast";
import { Button } from "./ui";

/** One-time password with a copy button. Shown once; nothing is stored. */
export function OneTimePassword({ password, title }: { password: string; title: string }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(password);
      setCopied(true);
      toast(t("passwordCopied"));
    } catch {
      toast(t("copyFailed"), "error");
    }
  }
  return (
    <div className="callout" role="group" aria-label={title}>
      <p className="callout-title">{title}</p>
      <div className="callout-secret">
        <code className="secret">{password}</code>
        <Button icon={copied ? Check : Copy} onClick={() => void copy()}>
          {copied ? t("copied") : t("copy")}
        </Button>
      </div>
      <p className="callout-help">{t("oneTimePasswordHelp")}</p>
    </div>
  );
}
