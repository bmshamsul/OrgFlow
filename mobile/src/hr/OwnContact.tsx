/** The signed-in person's own personal email and phone, which they may change at any time. */
import { meContactGet, meContactUpdate } from "@orgflow/api-client";
import { Pencil } from "lucide-react-native";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { call, errorText, fieldErrors, useLoad, type Outcome } from "../admin/api";
import { callingCountries, formatPhone } from "../admin/phone";
import { useReferenceData } from "../referenceData";
import { t } from "../strings";
import { space } from "../theme";
import {
  Button,
  ErrorText,
  ListGroup,
  ListRow,
  PhoneField,
  SectionCard,
  SkeletonRows,
  TextField,
} from "../ui";

type Contact = { personal_email: string; personal_phone: string };

export function OwnContact({ notify }: { notify: (message: string) => void }) {
  const reference = useReferenceData();
  const loaded = useLoad(
    () => call<Contact>(meContactGet() as never) as Promise<Outcome<Contact>>,
    "own-contact",
  );
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Contact>({ personal_email: "", personal_phone: "" });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<Contact> | null>(null);
  const data = loaded.data;
  if (!data) return loaded.failed ? null : <SkeletonRows count={2} />;
  const errors = fieldErrors(failure);

  async function save() {
    setBusy(true);
    setFailure(null);
    const result = await call<Contact>(meContactUpdate({ body: draft }) as never);
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    setEditing(false);
    notify(t("hrDetailsSaved"));
    loaded.reload();
  }

  const countries = callingCountries(reference);
  return (
    <SectionCard
      title={t("personalContact")}
      padded={editing}
      testID="own-contact"
      action={
        editing
          ? undefined
          : {
              label: t("edit"),
              onPress: () => {
                setFailure(null);
                setDraft(data);
                setEditing(true);
              },
              testID: "own-contact-edit",
            }
      }
    >
      {editing ? (
        <View style={styles.form}>
          <TextField
            label={t("personalEmail")}
            value={draft.personal_email}
            onChangeText={(v) => setDraft((d) => ({ ...d, personal_email: v }))}
            error={errors.personal_email}
            keyboardType="email-address"
            autoComplete="email"
            autoCapitalize="none"
            testID="own-contact-email"
          />
          <PhoneField
            label={t("personalPhone")}
            value={draft.personal_phone}
            onChange={(v) => setDraft((d) => ({ ...d, personal_phone: v }))}
            reference={reference}
            error={errors.personal_phone}
            testID="own-contact-phone"
          />
          {failure && !failure.ok && Object.keys(errors).length === 0 ? (
            <ErrorText testID="own-contact-error">{errorText(failure)}</ErrorText>
          ) : null}
          <View style={styles.actions}>
            <Button
              label={t("cancel")}
              kind="text"
              fullWidth={false}
              onPress={() => setEditing(false)}
              testID="own-contact-cancel"
            />
            <Button
              label={t("save")}
              fullWidth={false}
              busy={busy}
              icon={Pencil}
              onPress={() => void save()}
              testID="own-contact-save"
            />
          </View>
        </View>
      ) : (
        <ListGroup>
          <ListRow title={t("personalEmail")} value={data.personal_email} />
          <ListRow
            title={t("personalPhone")}
            value={data.personal_phone ? formatPhone(data.personal_phone, countries) : ""}
          />
        </ListGroup>
      )}
    </SectionCard>
  );
}

const styles = StyleSheet.create({
  form: { gap: space.md },
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: space.sm },
});
