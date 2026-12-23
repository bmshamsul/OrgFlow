import { roleTemplatesList, rolesFromTemplate } from "@orgflow/api-client";
import type { RoleTemplate } from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Lock, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";

import { call } from "../api";
import { isOwner } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { Modal } from "./Dialog";
import { Button, Chip, ErrorBanner, Loading, TextField, fieldError } from "./ui";

/** The ready-made access levels: pick one and get an ordinary level with its rights. A template
 * that holds pay or private HR rights can be added by an Owner only; the server decides. */
export function ReadyMadeLevels({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const { me } = useSession();
  const queryClient = useQueryClient();
  const [picked, setPicked] = useState<RoleTemplate | null>(null);
  const [name, setName] = useState("");
  const templates = useQuery({
    queryKey: ["role-templates"],
    queryFn: () => call(roleTemplatesList()),
    enabled: open,
  });
  const create = useMutation({
    mutationFn: () =>
      call(
        rolesFromTemplate({
          body: { template: picked?.key ?? "", name: name.trim() || undefined },
        }),
      ),
    onSuccess: async (role) => {
      await queryClient.invalidateQueries({ queryKey: ["roles"] });
      await queryClient.invalidateQueries({ queryKey: ["role-templates"] });
      close();
      onCreated(role.id);
    },
  });
  function close() {
    setPicked(null);
    setName("");
    create.reset();
    onClose();
  }
  function choose(template: RoleTemplate) {
    setPicked(template);
    setName(template.name);
    create.reset();
  }
  const owner = isOwner(me);
  return (
    <Modal open={open} title={t("acxTemplateTitle")} onClose={close} wide>
      {picked ? (
        <form
          noValidate
          className="form-stack"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          <p>{picked.description}</p>
          <TextField
            label={t("acxTemplateName")}
            value={name}
            onChange={(e) => setName(e.target.value)}
            error={fieldError(create.error, "name")}
          />
          <ErrorBanner error={create.error} />
          <div className="form-actions">
            <Button type="button" onClick={() => setPicked(null)}>
              {t("back")}
            </Button>
            <Button kind="primary" type="submit" icon={Plus} busy={create.isPending}>
              {t("acxTemplateAdd")}
            </Button>
          </div>
        </form>
      ) : (
        <div className="form-stack">
          <p className="muted">{t("acxTemplateHelp")}</p>
          <ErrorBanner error={templates.error} />
          {templates.isPending ? <Loading /> : null}
          <ul className="template-list">
            {(templates.data?.results ?? []).map((tpl) => {
              const blocked = tpl.sensitive && !owner;
              return (
                <li key={tpl.key} className="template-row">
                  <div>
                    <strong>{tpl.name}</strong>{" "}
                    {tpl.sensitive ? (
                      <Chip icon={Lock} tone="warning">
                        {t("acxTemplateOwnerOnly")}
                      </Chip>
                    ) : null}
                    <p className="muted">{tpl.description}</p>
                    <p className="perm-note">
                      {t("acxTemplateRights", { count: tpl.grants.length })}
                      {tpl.exists ? ` · ${t("acxTemplateExists")}` : ""}
                    </p>
                  </div>
                  <Button
                    onClick={() => choose(tpl)}
                    disabled={blocked}
                    aria-label={`${t("acxTemplateAdd")}: ${tpl.name}`}
                  >
                    {t("acxTemplateUse")}
                  </Button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </Modal>
  );
}
