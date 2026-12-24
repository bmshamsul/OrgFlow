import { usePreventRemove } from "expo-router";
import { useState, useSyncExternalStore, type ReactNode } from "react";

import { lastSaved, nextEdit, onSaved } from "../dirtyState";
import { t } from "../strings";
import { DirtyContext } from "./controls";
import { ConfirmDialog } from "./forms";

/**
 * Wraps a full-screen form: when something was typed and not saved, Back (the arrow, the system
 * gesture or the hardware key) asks "Discard changes?" first (UI review M2).
 */
export function DiscardGuard({ children }: { children: ReactNode }) {
  const [edited, setEdited] = useState(0);
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  const [discarded, setDiscarded] = useState(false);
  const saved = useSyncExternalStore(onSaved, lastSaved, lastSaved);
  const dirty = !discarded && edited > saved;
  usePreventRemove(dirty, ({ repeat }) => {
    // A save that finished just before the navigation has not re-rendered yet: leave anyway.
    if (edited <= lastSaved()) {
      setDiscarded(true);
      setTimeout(repeat, 0);
      return;
    }
    setLeaving(() => repeat);
  });

  return (
    <DirtyContext.Provider value={() => setEdited(nextEdit())}>
      {children}
      <ConfirmDialog
        visible={leaving !== null}
        title={t("discardTitle")}
        body={t("discardBody")}
        confirmLabel={t("discardConfirm")}
        cancelLabel={t("discardKeep")}
        danger
        onConfirm={() => {
          const go = leaving;
          setLeaving(null);
          setDiscarded(true);
          // The prevention ends with the next render; leave after it.
          setTimeout(() => go?.(), 0);
        }}
        onCancel={() => setLeaving(null)}
        testID="discard-confirm"
      />
    </DirtyContext.Provider>
  );
}
