/** The people of a department or branch: a card with a count heading, person rows and "Load more".
 * Used by the department and branch pages. */
import { employeesList, type Employee } from "@orgflow/api-client";
import { router } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { personDetail } from "./format";
import { t } from "./strings";
import { space } from "./theme";
import { Body, Button, ListGroup, PersonRow, SectionCard, SkeletonRows } from "./ui";

const PAGE_SIZE = 25;

export function PeopleList({
  filter,
  testIDPrefix,
  onCount,
}: {
  filter: { department?: string; include_sub_departments?: boolean; branch?: string };
  testIDPrefix: string;
  onCount?: (count: number) => void;
}) {
  const [rows, setRows] = useState<Employee[] | null>(null);
  const [count, setCount] = useState(0);
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const latest = useRef(0);
  const { department, include_sub_departments: includeSub, branch } = filter;

  const load = useCallback(
    async (pageNumber: number) => {
      const ticket = ++latest.current;
      setBusy(true);
      try {
        const result = await employeesList({
          query: {
            department,
            include_sub_departments: includeSub,
            branch,
            page: pageNumber,
            page_size: PAGE_SIZE,
          },
        });
        if (ticket !== latest.current) return;
        if (result.data) {
          const data = result.data;
          setRows((previous) =>
            pageNumber === 1 || !previous ? data.results : [...previous, ...data.results],
          );
          setCount(data.count);
          onCount?.(data.count);
          setPage(pageNumber);
          setFailed(false);
        } else setFailed(true);
      } catch {
        if (ticket === latest.current) setFailed(true);
      } finally {
        if (ticket === latest.current) setBusy(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onCount is a notification only
    [department, includeSub, branch],
  );

  useEffect(() => {
    const timer = setTimeout(() => void load(1), 0);
    return () => clearTimeout(timer);
  }, [load]);

  return (
    <SectionCard
      title={rows ? t("peopleHeading", { count }) : t("tabPeople")}
      padded={false}
      testID={`${testIDPrefix}-people`}
    >
      {failed && !rows ? (
        <View style={styles.pad}>
          <Body tone="secondary">{t("loadFailed")}</Body>
          <Button label={t("retry")} kind="outlined" onPress={() => void load(1)} />
        </View>
      ) : !rows ? (
        <SkeletonRows count={3} />
      ) : rows.length === 0 ? (
        <View style={styles.pad}>
          <Body tone="secondary" testID={`${testIDPrefix}-no-people`}>
            {t("peopleNone")}
          </Body>
        </View>
      ) : (
        <ListGroup>
          {rows.map((person) => (
            <PersonRow
              key={person.id}
              id={person.id}
              name={person.full_name}
              detail={personDetail(person)}
              onPress={() => router.push({ pathname: "/employee/[id]", params: { id: person.id } })}
              testID={`${testIDPrefix}-person-${person.employee_code}`}
            />
          ))}
        </ListGroup>
      )}
      {rows && rows.length < count ? (
        <View style={styles.pad}>
          <Button
            label={t("loadMore")}
            kind="outlined"
            busy={busy}
            onPress={() => void load(page + 1)}
            testID={`${testIDPrefix}-load-more`}
          />
        </View>
      ) : null}
    </SectionCard>
  );
}

const styles = StyleSheet.create({ pad: { padding: space.lg, gap: space.md } });
