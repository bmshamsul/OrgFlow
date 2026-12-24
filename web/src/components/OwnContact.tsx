/** The signed-in person's own personal email and phone, which they may change at any time. */
import { meContactGet, meContactUpdate } from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil } from "lucide-react";
import { useState, type FormEvent } from "react";

import { call } from "../api";
import { useReferenceData } from "../data";
import { callingCountries, formatPhone } from "../phone";
import { t } from "../strings";
import { PhoneField } from "./PhoneField";
import { useToast } from "./Toast";
import { Button, DetailList, ErrorBanner, Loading, SectionCard, TextField, fieldError } from "./ui";

type Contact = { personal_email: string; personal_phone: string };

export function OwnContactCard({ onSaved }: { onSaved?: () => void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const countries = callingCountries(useReferenceData().data);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Contact>({ personal_email: "", personal_phone: "" });
  const query = useQuery({
    queryKey: ["me", "contact"],
    retry: false,
    queryFn: async () => (await call(meContactGet())) as Contact,
  });
  const save = useMutation({
    mutationFn: async () => (await call(meContactUpdate({ body: draft }))) as Contact,
    onSuccess: (data) => {
      queryClient.setQueryData(["me", "contact"], data);
      void queryClient.invalidateQueries({ queryKey: ["employee"] });
      setEditing(false);
      toast(t("saved"));
      onSaved?.();
    },
  });
  if (query.isPending) return <Loading />;
  if (!query.data) return <ErrorBanner error={query.error} />;
  const data = query.data;
  return (
    <SectionCard
      title={t("personalContact")}
      actions={
        editing ? undefined : (
          <Button
            kind="ghost"
            icon={Pencil}
            onClick={() => {
              save.reset();
              setDraft(data);
              setEditing(true);
            }}
          >
            {t("edit")}
            <span className="sr-only"> {t("personalContact")}</span>
          </Button>
        )
      }
    >
      {editing ? (
        <form
          noValidate
          className="form-stack"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <ErrorBanner error={save.error} />
          <div className="form-grid">
            <TextField
              label={t("personalEmail")}
              type="email"
              autoComplete="email"
              value={draft.personal_email}
              onChange={(e) => setDraft({ ...draft, personal_email: e.target.value })}
              error={fieldError(save.error, "personal_email")}
            />
            <PhoneField
              label={t("personalPhone")}
              value={draft.personal_phone}
              onChange={(value) => setDraft((d) => ({ ...d, personal_phone: value }))}
              error={fieldError(save.error, "personal_phone")}
            />
          </div>
          <div className="form-actions form-actions-end">
            <Button onClick={() => setEditing(false)}>{t("cancel")}</Button>
            <Button kind="primary" type="submit" busy={save.isPending}>
              {t("save")}
            </Button>
          </div>
        </form>
      ) : (
        <DetailList
          rows={[
            {
              label: t("personalEmail"),
              value: data.personal_email ? (
                <a href={`mailto:${data.personal_email}`}>{data.personal_email}</a>
              ) : null,
            },
            {
              label: t("personalPhone"),
              value: data.personal_phone ? (
                <a href={`tel:${data.personal_phone}`}>
                  {formatPhone(data.personal_phone, countries)}
                </a>
              ) : null,
            },
          ]}
        />
      )}
    </SectionCard>
  );
}
