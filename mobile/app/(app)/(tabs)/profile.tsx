import {
  ArrowLeftRight,
  Blocks,
  Building2,
  History,
  IdCard,
  Info,
  KeyRound,
  Layers,
  LogOut,
  Mail,
  ScrollText,
  Server,
  ServerCog,
  ShieldCheck,
  Smartphone,
  UserCog,
} from "lucide-react-native";
import { router } from "expo-router";
import { StyleSheet, View } from "react-native";

import { adminAreas, hasAdminAreas } from "../../../src/admin/permissions";
import { fullNameOf } from "../../../src/format";
import { accessFor } from "../../../src/navigation";
import { useSession, useSessionManager } from "../../../src/SessionContext";
import { t } from "../../../src/strings";
import { space } from "../../../src/theme";
import { APP_VERSION } from "../../../src/version";
import {
  Avatar,
  Button,
  Chip,
  ListGroup,
  ListRow,
  Screen,
  SectionCard,
  Txt,
} from "../../../src/ui";

/** Me: the signed-in account, security actions and the connected server. */
export default function Profile() {
  const manager = useSessionManager();
  const { me, serverUrl, info } = useSession();
  const access = accessFor(me);
  const areas = adminAreas(me);
  const name = fullNameOf(me);
  const employee = me?.employee;
  return (
    <Screen title={t("me")} testID="me">
      <SectionCard>
        <View style={styles.header}>
          <Avatar name={name} id={employee?.id ?? me?.user.id ?? ""} size={56} />
          <View style={styles.flex}>
            <Txt variant="sectionTitle" numberOfLines={2}>
              {name}
            </Txt>
            <Txt variant="secondary" tone="secondary" numberOfLines={1}>
              {employee?.job_title || me?.user.email}
            </Txt>
          </View>
        </View>
        {me?.roles.length ? (
          <View style={styles.roles} testID="roles">
            {me.roles.map((role) => (
              <Chip key={role.id} label={role.name} />
            ))}
          </View>
        ) : null}
      </SectionCard>

      <SectionCard title={t("account")} padded={false}>
        <ListGroup>
          <ListRow icon={Mail} title={t("email")} value={me?.user.email} />
          <ListRow
            icon={IdCard}
            title={t("linkedEmployee")}
            value={employee ? `${employee.full_name} (${employee.employee_code})` : t("none")}
            onPress={
              employee && access.directory
                ? () => router.push({ pathname: "/employee/[id]", params: { id: employee.id } })
                : undefined
            }
          />
          <ListRow icon={Building2} title={t("organization")} value={me?.organization?.name} />
        </ListGroup>
      </SectionCard>

      {hasAdminAreas(me) ? (
        <SectionCard title={t("administration")} padded={false} testID="section-administration">
          <ListGroup>
            {areas.organization ? (
              <ListRow
                icon={Building2}
                title={t("adminOrganization")}
                subtitle={t("adminOrganizationHint")}
                onPress={() => router.push("/admin/organization")}
                testID="admin-organization"
              />
            ) : null}
            {areas.users ? (
              <ListRow
                icon={UserCog}
                title={t("adminUsers")}
                subtitle={t("adminUsersHint")}
                onPress={() => router.push("/admin/users")}
                testID="admin-users"
              />
            ) : null}
            {areas.accessLevels ? (
              <ListRow
                icon={ShieldCheck}
                title={t("adminAccessLevels")}
                subtitle={t("adminAccessLevelsHint")}
                onPress={() => router.push("/admin/roles")}
                testID="admin-roles"
              />
            ) : null}
            {areas.modules ? (
              <ListRow
                icon={Blocks}
                title={t("adminModules")}
                subtitle={t("adminModulesHint")}
                onPress={() => router.push("/admin/modules")}
                testID="admin-modules"
              />
            ) : null}
            {areas.audit ? (
              <ListRow
                icon={ScrollText}
                title={t("adminAudit")}
                subtitle={t("adminAuditHint")}
                onPress={() => router.push("/admin/audit")}
                testID="admin-audit"
              />
            ) : null}
            {areas.logins ? (
              <ListRow
                icon={History}
                title={t("adminLogins")}
                subtitle={t("adminLoginsHint")}
                onPress={() => router.push("/admin/logins")}
                testID="admin-logins"
              />
            ) : null}
          </ListGroup>
        </SectionCard>
      ) : null}

      <SectionCard title={t("security")} padded={false}>
        <ListGroup>
          <ListRow
            icon={KeyRound}
            title={t("changePassword")}
            onPress={() => router.push("/password")}
            testID="open-password"
          />
          <ListRow
            icon={Smartphone}
            title={t("signOutEverywhere")}
            subtitle={t("signOutEverywhereHint")}
            onPress={() => void manager.logout(true)}
            testID="sign-out-all"
          />
        </ListGroup>
      </SectionCard>

      <SectionCard title={t("server")} padded={false} testID="section-server">
        <ListGroup>
          <ListRow icon={Server} title={t("serverAddressLabel")} value={serverUrl} />
          <ListRow icon={ServerCog} title={t("serverVersion")} value={info?.server_version} />
          <ListRow
            icon={Layers}
            title={t("apiVersions")}
            value={info?.supported_api_versions.join(", ")}
          />
          <ListRow icon={Info} title={t("appVersion")} value={APP_VERSION} />
          <ListRow
            icon={ArrowLeftRight}
            title={t("changeServer")}
            onPress={() => void manager.changeServer()}
            testID="leave-server"
          />
        </ListGroup>
      </SectionCard>

      <Button
        label={t("signOut")}
        kind="danger"
        icon={LogOut}
        onPress={() => void manager.logout()}
        testID="sign-out"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", gap: space.lg },
  roles: { flexDirection: "row", flexWrap: "wrap", gap: space.sm, marginTop: space.lg },
});
