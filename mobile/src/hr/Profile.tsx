/** The HR details of one employee (the Details tab of a profile, and "My HR details" on the Me tab),
 * grouped in sections. A section is read as rows; Edit turns it into a form of the fields the
 * caller may change and saves only what changed. Private fields carry a lock. Required details
 * that are still empty are listed in the completeness card. */
import { hrEmployeeValuesUpdate, hrMyValuesUpdate } from "@orgflow/api-client";
import { CircleCheck, Lock, Pencil } from "lucide-react-native";
import { useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";

import { errorText, fieldErrors, useLoad, type Outcome } from "../admin/api";
import { useOrganizationCountry } from "../admin/data";
import { AttachmentRow } from "../leave/Attachments";
import { useReferenceData } from "../referenceData";
import { t } from "../strings";
import { space, useTheme } from "../theme";
import {
  Body,
  Button,
  Chip,
  EmptyState,
  ErrorText,
  ListGroup,
  ListRow,
  Notice,
  SectionCard,
  SkeletonRows,
} from "../ui";
import { DynamicField } from "./DynamicField";
import { CompletionCard, EmployeeRequests, RequestSheet } from "./Requests";
import { hrCall, loadProfile } from "./api";
import { valueText } from "./display";
import {
  changed,
  draftOf,
  payloadOf,
  valueErrors,
  type Draft,
  type Profile,
  type ProfileField,
  type ProfileSection,
} from "./model";

export function HrProfile({
  employeeId,
  canSeePrivate,
  notify,
  canRequest = false,
  documentsOn = false,
}: {
  /** The employee, or null for the signed-in person's own record. */
  employeeId: string | null;
  /** The caller holds hr.private.view (for another employee). Own data is always complete. */
  canSeePrivate: boolean;
  notify: (message: string) => void;
  /** HR may ask this employee for fields and documents (hr.profile.update for them). */
  canRequest?: boolean;
  /** The documents feature is on, so document types can be requested. */
  documentsOn?: boolean;
}) {
  const theme = useTheme();
  const loaded = useLoad(() => loadProfile(employeeId), employeeId ?? "me");
  const reference = useReferenceData();
  const country = useOrganizationCountry();
  const [editing, setEditing] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [requestsKey, setRequestsKey] = useState(0);

  const profile = loaded.data;
  const labels = useMemo(() => {
    const found = new Map<string, string>();
    for (const section of profile?.sections ?? [])
      for (const field of section.fields) found.set(field.key, field.label);
    return found;
  }, [profile]);

  if (!profile) {
    return loaded.failed ? (
      <View style={styles.pad}>
        <ErrorText testID="hr-profile-error">{t("loadFailed")}</ErrorText>
        <Button label={t("retry")} kind="outlined" onPress={loaded.reload} />
      </View>
    ) : (
      <SkeletonRows count={4} />
    );
  }

  const start = (section: ProfileSection) => {
    const initial: Record<string, Draft> = {};
    for (const field of section.fields)
      if (field.editable) initial[field.key] = draftOf(field, field.value, field.file);
    setDrafts(initial);
    setFailure(null);
    setEditing(section.id);
  };

  async function save(section: ProfileSection) {
    const values: Record<string, unknown> = {};
    for (const field of section.fields) {
      if (!field.editable) continue;
      const after = drafts[field.key] ?? null;
      const before = draftOf(field, field.value, field.file);
      if (changed(field, before, after)) values[field.key] = payloadOf(field, after);
    }
    if (Object.keys(values).length === 0) {
      setEditing(null);
      return;
    }
    setBusy(true);
    setFailure(null);
    const result = await hrCall<Profile>(
      employeeId
        ? hrEmployeeValuesUpdate({ path: { employee_id: employeeId }, body: { values } })
        : hrMyValuesUpdate({ body: { values } }),
    );
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    setEditing(null);
    notify(t("hrDetailsSaved"));
    loaded.reload();
  }

  const missing = profile.completeness.missing.map((key) => labels.get(key) ?? key);
  const errors = valueErrors(fieldErrors(failure));
  const general =
    failure && !failure.ok && Object.keys(errors).length === 0 ? errorText(failure) : "";

  return (
    <View style={styles.stack} testID="hr-profile">
      {profile.completion && (profile.completion.total > 0 || canRequest) ? (
        <CompletionCard
          completion={profile.completion}
          canRequest={Boolean(employeeId) && canRequest && profile.can_sign_in !== false}
          onRequest={() => setAsking(true)}
        />
      ) : null}
      {employeeId && canRequest && profile.can_sign_in === false ? (
        <Notice tone="info" testID="hr-no-account">
          {t("hrNoAccountNote")}
        </Notice>
      ) : null}
      {employeeId && canRequest && profile.can_sign_in !== false ? (
        <EmployeeRequests
          employeeId={employeeId}
          canCancel
          reloadKey={requestsKey}
          notify={notify}
          onChanged={loaded.reload}
        />
      ) : null}
      {!profile.completion && profile.completeness.required > 0 ? (
        <SectionCard testID="hr-completeness">
          <View style={styles.row}>
            {profile.completeness.complete ? (
              <CircleCheck size={20} strokeWidth={1.75} color={theme.success} />
            ) : null}
            <Body testID="hr-completeness-text">
              {profile.completeness.complete
                ? t("hrComplete")
                : t("hrIncomplete", {
                    filled: profile.completeness.filled,
                    required: profile.completeness.required,
                  })}
            </Body>
          </View>
          {missing.length ? (
            <Body tone="secondary" testID="hr-missing">
              {t("hrMissing", { list: missing.join(", ") })}
            </Body>
          ) : null}
        </SectionCard>
      ) : null}

      {!employeeId || canSeePrivate ? null : (
        <Notice icon={Lock} testID="hr-private-note">
          {t("hrPrivateHidden")}
        </Notice>
      )}

      {profile.sections.length === 0 ? (
        <SectionCard>
          <EmptyState icon={Lock} title={t("hrNoDetails")} testID="hr-profile-empty" />
        </SectionCard>
      ) : null}

      {profile.sections.map((section) => {
        const open = editing === section.id;
        const editable = section.fields.some((f) => f.editable);
        return (
          <SectionCard
            key={section.id}
            title={section.name}
            padded={open}
            testID={`hr-section-${section.key}`}
            action={
              editable && !open
                ? {
                    label: t("edit"),
                    onPress: () => start(section),
                    testID: `hr-edit-${section.key}`,
                  }
                : undefined
            }
          >
            {open ? (
              <View style={styles.form}>
                {section.fields.map((field) =>
                  field.editable ? (
                    <DynamicField
                      key={field.id}
                      field={field}
                      value={drafts[field.key] ?? null}
                      onChange={(value) => setDrafts((d) => ({ ...d, [field.key]: value }))}
                      error={errors[field.key]}
                      reference={reference}
                      defaultCountry={country || undefined}
                      onBusy={setUploading}
                    />
                  ) : (
                    <ReadRow key={field.id} field={field} reference={reference} />
                  ),
                )}
                {general ? <ErrorText testID="hr-save-error">{general}</ErrorText> : null}
                <View style={styles.actions}>
                  <Button
                    label={t("cancel")}
                    kind="text"
                    fullWidth={false}
                    onPress={() => setEditing(null)}
                    testID={`hr-cancel-${section.key}`}
                  />
                  <Button
                    label={t("save")}
                    fullWidth={false}
                    busy={busy}
                    disabled={uploading}
                    icon={Pencil}
                    onPress={() => void save(section)}
                    testID={`hr-save-${section.key}`}
                  />
                </View>
              </View>
            ) : (
              <ListGroup>
                {section.fields.map((field) => (
                  <ReadRow key={field.id} field={field} reference={reference} />
                ))}
              </ListGroup>
            )}
          </SectionCard>
        );
      })}
      {employeeId && canRequest && profile.employee ? (
        <RequestSheet
          visible={asking}
          employeeId={employeeId}
          name={profile.employee.full_name}
          profile={profile}
          documentsOn={documentsOn}
          onClose={() => setAsking(false)}
          onSent={(message) => {
            setAsking(false);
            notify(message);
            setRequestsKey((n) => n + 1);
            loaded.reload();
          }}
        />
      ) : null}
    </View>
  );
}

function ReadRow({
  field,
  reference,
}: {
  field: ProfileField;
  reference: ReturnType<typeof useReferenceData>;
}) {
  const lock = field.private ? <Chip icon={Lock} label={t("hrPrivate")} /> : undefined;
  if (field.field_type === "file" && field.file)
    return (
      <View>
        <AttachmentRow file={field.file} />
      </View>
    );
  return (
    <ListRow
      title={field.label}
      value={valueText(field, field.value, reference)}
      trailing={lock}
      testID={`hr-value-${field.key}`}
    />
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.lg },
  pad: { padding: space.lg, gap: space.md },
  row: { flexDirection: "row", alignItems: "center", gap: space.sm },
  form: { gap: space.md },
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: space.sm },
});
