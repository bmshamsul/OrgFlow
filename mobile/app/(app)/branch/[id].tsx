import {
  branchesDeactivate,
  branchesGet,
  branchesReactivate,
  employeesGet,
  type Branch,
  type Employee,
} from "@orgflow/api-client";
import { Hash, MapPin, Pencil, Phone, Power, PowerOff, Store } from "lucide-react-native";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";

import { call, errorText, type Outcome } from "../../../src/admin/api";
import { takeFlash } from "../../../src/admin/flash";
import { adminAccess } from "../../../src/admin/permissions";
import { formatPhone, callingCountries } from "../../../src/admin/phone";
import { PeopleList } from "../../../src/PeopleList";
import { accessFor } from "../../../src/navigation";
import { countryName, useReferenceData } from "../../../src/referenceData";
import { useSession } from "../../../src/SessionContext";
import { t } from "../../../src/strings";
import {
  Button,
  Chip,
  EmptyState,
  ErrorText,
  PersonRow,
  Snackbar,
  ListGroup,
  ListRow,
  Notice,
  PageHeader,
  Screen,
  SectionCard,
  Skeleton,
  StatusPill,
} from "../../../src/ui";

/** A branch: its address and the people placed there. */
export default function BranchPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <BranchView key={String(id)} id={String(id)} />;
}

function BranchView({ id }: { id: string }) {
  const { me } = useSession();
  const access = accessFor(me);
  const admin = adminAccess(me);
  const reference = useReferenceData();
  const [nonce, setNonce] = useState(0);
  const [message, setMessage] = useState("");
  const [actionError, setActionError] = useState("");
  const [head, setHead] = useState<Employee | null>(null);
  const first = useRef(true);
  useFocusEffect(
    useCallback(() => {
      const saved = takeFlash();
      if (saved) setMessage(saved);
      if (first.current) first.current = false;
      else setNonce((n) => n + 1);
    }, []),
  );
  const [branch, setBranch] = useState<Branch | null>(null);
  const [missing, setMissing] = useState(false);
  const [people, setPeople] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    branchesGet({ path: { branch_id: id } })
      .then((result) => {
        if (!active) return;
        if (result.data) setBranch(result.data);
        else setMissing(true);
      })
      .catch(() => active && setMissing(true));
    return () => {
      active = false;
    };
  }, [id, nonce]);

  const headId = branch?.head_id ?? null;
  useEffect(() => {
    let active = true;
    if (!headId || !access.directory) return undefined;
    employeesGet({ path: { employee_id: headId } })
      .then((result) => active && setHead(result.data ?? null))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [headId, access.directory]);

  async function setActive(active: boolean) {
    setActionError("");
    const result: Outcome<unknown> = await call(
      active
        ? branchesReactivate({ path: { branch_id: id } })
        : branchesDeactivate({ path: { branch_id: id } }),
    );
    if (result.ok) {
      setMessage(active ? t("branchReactivated") : t("branchDeactivated"));
      setNonce((n) => n + 1);
    } else setActionError(errorText(result));
  }

  if (missing) {
    return (
      <Screen centered>
        <EmptyState icon={Store} title={t("notFound")} testID="branch-missing" />
      </Screen>
    );
  }
  if (!branch) {
    return (
      <Screen>
        <Skeleton height={48} />
        <Skeleton height={96} />
      </Screen>
    );
  }

  const place = [branch.city, countryName(reference, branch.country)].filter(Boolean).join(", ");
  const subtitle = [
    place,
    people !== null
      ? people === 1
        ? t("peopleCountOne")
        : t("peopleCount", { count: people })
      : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <Screen
      testID="branch-page"
      overlay={<Snackbar message={message} onDismiss={() => setMessage("")} />}
    >
      <PageHeader icon={Store} title={branch.name} subtitle={subtitle || undefined}>
        {branch.code ? <Chip label={branch.code} /> : null}
        {branch.is_active ? null : <StatusPill label={t("inactiveLabel")} tone="neutral" />}
      </PageHeader>

      <ErrorText testID="branch-action-error">{actionError}</ErrorText>
      {admin.manageBranches && branch.can_manage === true && branch.is_active ? (
        <Button
          label={t("edit")}
          icon={Pencil}
          kind="outlined"
          onPress={() => router.push({ pathname: "/branch/edit", params: { id: branch.id } })}
          testID="edit-branch"
        />
      ) : null}

      {head ? (
        <SectionCard padded={false}>
          <PersonRow
            id={head.id}
            name={head.full_name}
            detail={`${t("branchHead")} · ${head.job_title || head.employee_code}`}
            onPress={() => router.push({ pathname: "/employee/[id]", params: { id: head.id } })}
            testID={`branch-head-${head.employee_code}`}
          />
        </SectionCard>
      ) : null}

      {branch.address || branch.phone ? (
        <SectionCard padded={false}>
          <ListGroup>
            {branch.address ? (
              <ListRow icon={MapPin} title={t("address")} value={branch.address} />
            ) : null}
            {branch.phone ? (
              <ListRow
                icon={Phone}
                title={t("phone")}
                value={formatPhone(branch.phone, callingCountries(reference))}
              />
            ) : null}
            {branch.code ? (
              <ListRow icon={Hash} title={t("codeLabel")} value={branch.code} />
            ) : null}
          </ListGroup>
        </SectionCard>
      ) : null}

      {access.directory ? (
        <PeopleList filter={{ branch: branch.id }} testIDPrefix="branch" onCount={setPeople} />
      ) : (
        <Notice>{t("peopleHidden")}</Notice>
      )}
      {admin.manageBranches && branch.can_manage === true ? (
        <SectionCard padded={false}>
          {branch.is_active ? (
            <ListRow
              icon={PowerOff}
              title={t("deactivate")}
              danger
              onPress={() => void setActive(false)}
              testID="deactivate-branch"
            />
          ) : (
            <ListRow
              icon={Power}
              title={t("reactivate")}
              onPress={() => void setActive(true)}
              testID="reactivate-branch"
            />
          )}
        </SectionCard>
      ) : null}
    </Screen>
  );
}
