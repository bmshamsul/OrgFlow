/** "Add a ready-made level": pick a template, name it, and get an ordinary access level. A
 * template that holds pay or private HR rights can be added by an Owner only. */
import { roleTemplatesList, rolesFromTemplate, type RoleTemplate } from "@orgflow/api-client";
import { router } from "expo-router";
import { useState } from "react";

import { useSession } from "../SessionContext";
import { t } from "../strings";
import { ConfirmDialog, Picker, TextField } from "../ui";
import { call, errorText, fieldErrors, useLoad, type Outcome } from "./api";
import { flash } from "./flash";
import { isOwner } from "./permissions";

export function ReadyMadeLevels({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { me } = useSession();
  const templates = useLoad(
    async () => {
      const result = await call(roleTemplatesList());
      return result.ok ? { ok: true as const, data: result.data.results } : result;
    },
    "role-templates",
    visible,
  );
  const [picked, setPicked] = useState<RoleTemplate | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const owner = isOwner(me);
  const options = (templates.data ?? []).map((tpl) => ({
    key: tpl.key,
    label: tpl.name,
    detail: [
      tpl.sensitive && !owner ? t("acxTemplateOwnerOnly") : "",
      t("acxTemplateRights", { count: tpl.grants.length }),
      tpl.description,
    ]
      .filter(Boolean)
      .join(" · "),
    disabled: tpl.sensitive && !owner,
  }));

  async function create() {
    if (!picked) return;
    setBusy(true);
    setFailure(null);
    const result = await call(
      rolesFromTemplate({ body: { template: picked.key, name: name.trim() || undefined } }),
    );
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    setPicked(null);
    onClose();
    flash(t("acxTemplateCreated"));
    router.push({ pathname: "/admin/role/[id]", params: { id: result.data.id } });
  }

  return (
    <>
      <Picker
        visible={visible && !picked}
        title={t("acxTemplateTitle")}
        options={options}
        selected={null}
        onClose={onClose}
        onSelect={(key) => {
          const found = (templates.data ?? []).find((tpl) => tpl.key === key);
          if (found) {
            setPicked(found);
            setName(found.name);
            setFailure(null);
          }
        }}
        testID="picker-templates"
      />
      <ConfirmDialog
        visible={visible && picked !== null}
        title={picked?.name ?? ""}
        body={picked?.description}
        confirmLabel={t("acxTemplateAdd")}
        busy={busy}
        error={
          failure && !failure.ok && !fieldErrors(failure).name ? errorText(failure) : undefined
        }
        onCancel={() => setPicked(null)}
        onConfirm={() => void create()}
        testID="confirm-template"
      >
        <TextField
          label={t("acxTemplateName")}
          value={name}
          onChangeText={setName}
          error={fieldErrors(failure).name}
          testID="template-name"
        />
      </ConfirmDialog>
    </>
  );
}
