/** Check-in areas (attendance.settings.manage): one circle per branch. A check-in made outside it is
 * flagged for review and never blocked. Coordinates are typed (there is no map and no location
 * library); an area is set from a place the person already knows, for example from a map app. */
import {
  attendanceGeofenceRemove,
  attendanceGeofenceSet,
  attendanceGeofencesList,
} from "@orgflow/api-client";
import { MapPin } from "lucide-react-native";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { call, errorText, fieldErrors, useLoad, type Outcome } from "../admin/api";
import { useBranches } from "../admin/data";
import { t } from "../strings";
import { space } from "../theme";
import {
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorText,
  ListGroup,
  ListRow,
  Screen,
  SectionCard,
  SkeletonRows,
  Snackbar,
  TextField,
  Txt,
} from "../ui";
import type { Geofence } from "./model";

type Editing = {
  branchId: string;
  name: string;
  latitude: string;
  longitude: string;
  radius: string;
};

const decimal = (text: string): number | null => {
  const value = Number(text.trim());
  return text.trim() !== "" && Number.isFinite(value) ? value : null;
};

export function Geofences() {
  const branches = useBranches();
  const fences = useLoad(() => call(attendanceGeofencesList()), "geofences");
  const [editing, setEditing] = useState<Editing | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const [local, setLocal] = useState<Record<string, string>>({});
  const [removing, setRemoving] = useState(false);
  const [message, setMessage] = useState("");
  const fields = { ...fieldErrors(failure), ...local };
  const byBranch = new Map(
    ((fences.data as unknown as Geofence[] | null) ?? []).map((g) => [g.branch.id, g] as const),
  );

  const open = (branch: { id: string; name: string }) => {
    const fence = byBranch.get(branch.id);
    setFailure(null);
    setLocal({});
    setEditing({
      branchId: branch.id,
      name: branch.name,
      latitude: fence ? String(fence.latitude) : "",
      longitude: fence ? String(fence.longitude) : "",
      radius: fence ? String(fence.radius_m) : "200",
    });
  };

  async function save() {
    if (!editing) return;
    const latitude = decimal(editing.latitude);
    const longitude = decimal(editing.longitude);
    const radius = /^\d{1,5}$/.test(editing.radius.trim()) ? Number(editing.radius) : null;
    const errors: Record<string, string> = {};
    if (latitude === null) errors.latitude = t("attGeofenceNumber");
    if (longitude === null) errors.longitude = t("attGeofenceNumber");
    if (radius === null) errors.radius_m = t("attGeofenceNumber");
    setLocal(errors);
    setFailure(null);
    if (latitude === null || longitude === null || radius === null) return;
    setBusy(true);
    const result = await call(
      attendanceGeofenceSet({
        path: { branch_id: editing.branchId },
        body: { latitude, longitude, radius_m: radius },
      }),
    );
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    setEditing(null);
    setMessage(t("attGeofenceSaved"));
    fences.reload();
  }

  async function remove() {
    if (!editing) return;
    setBusy(true);
    const result = await call(attendanceGeofenceRemove({ path: { branch_id: editing.branchId } }));
    setBusy(false);
    setRemoving(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    setEditing(null);
    setMessage(t("attGeofenceRemoved"));
    fences.reload();
  }

  const list = branches.data ?? [];
  return (
    <Screen
      testID="att-geofences"
      overlay={
        <Snackbar message={message} onDismiss={() => setMessage("")} testID="att-geofence-flash" />
      }
    >
      <Txt variant="secondary" tone="secondary">
        {t("attGeofencesHelp")}
      </Txt>
      {editing ? (
        <SectionCard title={editing.name} testID="att-geofence-form">
          <View style={styles.gap}>
            <TextField
              label={t("attGeofenceLatitude")}
              value={editing.latitude}
              onChangeText={(v) => setEditing({ ...editing, latitude: v })}
              keyboardType="numbers-and-punctuation"
              error={fields.latitude}
              testID="att-geofence-latitude"
            />
            <TextField
              label={t("attGeofenceLongitude")}
              value={editing.longitude}
              onChangeText={(v) => setEditing({ ...editing, longitude: v })}
              keyboardType="numbers-and-punctuation"
              error={fields.longitude}
              testID="att-geofence-longitude"
            />
            <TextField
              label={t("attGeofenceRadius")}
              value={editing.radius}
              onChangeText={(v) => setEditing({ ...editing, radius: v })}
              keyboardType="number-pad"
              error={fields.radius_m}
              testID="att-geofence-radius"
            />
            {failure && !failure.ok && Object.keys(fieldErrors(failure)).length === 0 ? (
              <ErrorText testID="att-geofence-error">{errorText(failure)}</ErrorText>
            ) : null}
            <Button
              label={t("attGeofenceSet")}
              busy={busy}
              onPress={() => void save()}
              testID="att-geofence-save"
            />
            {byBranch.has(editing.branchId) ? (
              <Button
                label={t("attGeofenceRemove")}
                kind="danger"
                onPress={() => setRemoving(true)}
                testID="att-geofence-remove"
              />
            ) : null}
            <Button
              label={t("cancel")}
              kind="text"
              onPress={() => setEditing(null)}
              testID="att-geofence-cancel"
            />
          </View>
        </SectionCard>
      ) : null}

      <SectionCard padded={false} testID="att-geofence-list">
        {branches.loading && !branches.data ? (
          <SkeletonRows count={3} />
        ) : list.length === 0 ? (
          <EmptyState icon={MapPin} title={t("attGeofenceNoBranches")} />
        ) : (
          <ListGroup>
            {list.map((b) => {
              const fence = byBranch.get(b.id);
              return (
                <ListRow
                  key={b.id}
                  icon={MapPin}
                  title={b.name}
                  subtitle={
                    fence
                      ? t("attGeofenceSummary", {
                          latitude: String(fence.latitude),
                          longitude: String(fence.longitude),
                          radius: fence.radius_m,
                        })
                      : t("attGeofenceNone")
                  }
                  onPress={() => open(b)}
                  testID={`att-geofence-${b.id}`}
                />
              );
            })}
          </ListGroup>
        )}
      </SectionCard>

      <ConfirmDialog
        visible={removing}
        title={t("attGeofenceRemove")}
        confirmLabel={t("attGeofenceRemove")}
        danger
        busy={busy}
        onConfirm={() => void remove()}
        onCancel={() => setRemoving(false)}
        testID="att-geofence-confirm"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({ gap: { gap: space.md } });
