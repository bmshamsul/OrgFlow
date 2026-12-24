import {
  branchesList,
  departmentsList,
  employeesList,
  type Branch,
  type Department,
  type Employee,
} from "@orgflow/api-client";
import { SearchX, UserPlus } from "lucide-react-native";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, RefreshControl, ScrollView, StyleSheet, View } from "react-native";

import { adminAccess } from "../../../src/admin/permissions";
import { TabActions } from "../../../src/comm/TopShortcuts";
import { useSession } from "../../../src/SessionContext";
import { personDetail } from "../../../src/format";
import { useParamSearch, useParamState } from "../../../src/paramState";
import { t } from "../../../src/strings";
import { space, useTheme } from "../../../src/theme";
import {
  Button,
  EmptyState,
  ErrorText,
  Fab,
  FilterChip,
  Picker,
  PersonRow,
  Screen,
  SearchField,
  SkeletonRows,
  type PickerOption,
} from "../../../src/ui";

const PAGE_SIZE = 25;

/** Read-only employee directory; the server filters it to the caller's scope. */
export default function Directory() {
  const theme = useTheme();
  const { me } = useSession();
  const admin = adminAccess(me);
  // Search and filters live in the route, so they survive Back and a restart (UI review M10).
  const [query, setQuery] = useParamSearch("q");
  const [departmentParam, setDepartmentParam] = useParamState("department");
  const [branchParam, setBranchParam] = useParamState("branch");
  const [rows, setRows] = useState<Employee[]>([]);
  const [page, setPage] = useState(1);
  const [count, setCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [departments, setDepartments] = useState<Department[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const department = departments.find((d) => d.id === departmentParam) ?? null;
  const branch = branches.find((b) => b.id === branchParam) ?? null;
  const [picking, setPicking] = useState<"department" | "branch" | null>(null);
  const latest = useRef(0);
  const busy = useRef(false);

  useEffect(() => {
    let active = true;
    // The choices for the filters; each filter still works if the other list fails to load.
    departmentsList({ query: { page_size: 100 } })
      .then((r) => active && setDepartments(r.data?.results ?? []))
      .catch(() => undefined);
    branchesList({ query: { page_size: 100 } })
      .then((r) => active && setBranches(r.data?.results ?? []))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const departmentId = departmentParam || undefined;
  const branchId = branchParam || undefined;
  const load = useCallback(
    async (q: string, pageNumber: number) => {
      const ticket = ++latest.current;
      busy.current = true;
      setLoading(true);
      setError("");
      try {
        const result = await employeesList({
          query: {
            q: q || undefined,
            department: departmentId,
            include_sub_departments: departmentId ? true : undefined,
            branch: branchId,
            page: pageNumber,
            page_size: PAGE_SIZE,
          },
        });
        if (ticket !== latest.current) return;
        if (result.data) {
          const data = result.data;
          setRows((previous) => (pageNumber === 1 ? data.results : [...previous, ...data.results]));
          setCount(data.count);
          setPage(pageNumber);
        } else {
          setError(t("loadFailed"));
        }
      } catch {
        if (ticket === latest.current) setError(t("loadFailed"));
      } finally {
        if (ticket === latest.current) {
          busy.current = false;
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [departmentId, branchId],
  );

  // Back from the add-employee form: reload so the new person shows.
  const seen = useRef(false);
  const [focusTick, setFocusTick] = useState(0);
  useFocusEffect(
    useCallback(() => {
      if (seen.current) setFocusTick((n) => n + 1);
      seen.current = true;
    }, []),
  );

  useEffect(() => {
    const timer = setTimeout(() => void load(query, 1), query ? 300 : 0);
    return () => clearTimeout(timer);
  }, [query, load, focusTick]);

  const more = () => {
    if (!busy.current && rows.length < count) void load(query, page + 1);
  };
  const first = loading && rows.length === 0;

  return (
    <Screen
      title={t("tabPeople")}
      trailing={<TabActions />}
      overlay={
        admin.addEmployee ? (
          <Fab
            label={t("newEmployee")}
            icon={UserPlus}
            onPress={() => router.push("/employee/new")}
            testID="add-employee"
          />
        ) : undefined
      }
      subtitle={count && !first ? t("peopleCount", { count }) : undefined}
      scroll={false}
    >
      <View style={styles.search}>
        <SearchField
          value={query}
          onChangeText={setQuery}
          placeholder={t("search")}
          testID="directory-search"
        />
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.chips}
        >
          <FilterChip
            label={t("department")}
            value={department?.name}
            onPress={() => setPicking("department")}
            testID="filter-department"
          />
          <FilterChip
            label={t("branch")}
            value={branch?.name}
            onPress={() => setPicking("branch")}
            testID="filter-branch"
          />
          {department || branch ? (
            <Button
              label={t("clearFilters")}
              kind="text"
              fullWidth={false}
              onPress={() => {
                setDepartmentParam("");
                setBranchParam("");
              }}
              testID="filter-clear"
            />
          ) : null}
        </ScrollView>
        <ErrorText>{error}</ErrorText>
      </View>
      {first ? (
        <SkeletonRows />
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(item) => item.id}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={admin.addEmployee ? styles.fabSpace : undefined}
          style={[styles.list, { backgroundColor: theme.surface, borderTopColor: theme.border }]}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                void load(query, 1);
              }}
              colors={[theme.primary]}
              progressBackgroundColor={theme.surface}
            />
          }
          renderItem={({ item }) => (
            <PersonRow
              id={item.id}
              name={item.full_name}
              detail={personDetail(item)}
              accessibilityLabel={`${item.full_name}, ${item.job_title || item.employee_code}`}
              onPress={() => router.push({ pathname: "/employee/[id]", params: { id: item.id } })}
              testID={`employee-${item.employee_code}`}
            />
          )}
          ItemSeparatorComponent={() => (
            <View style={[styles.separator, { backgroundColor: theme.border }]} />
          )}
          onEndReachedThreshold={0.4}
          onEndReached={more}
          ListEmptyComponent={
            error ? undefined : (
              <EmptyState
                icon={SearchX}
                title={t("noResults")}
                body={t("peopleEmptyBody")}
                testID="people-empty"
              />
            )
          }
          ListFooterComponent={
            rows.length < count ? (
              <View style={styles.footer}>
                <Button
                  label={t("loadMore")}
                  kind="outlined"
                  busy={loading}
                  onPress={more}
                  testID="load-more"
                />
              </View>
            ) : undefined
          }
        />
      )}
      <Picker
        visible={picking === "department"}
        title={t("department")}
        options={departments.map(toOption)}
        selected={department?.id ?? null}
        clearLabel={t("allDepartments")}
        searchPlaceholder={t("searchDepartments")}
        onClose={() => setPicking(null)}
        onSelect={(key) => {
          setDepartmentParam(key ?? "");
          setPicking(null);
        }}
        testID="picker-department"
      />
      <Picker
        visible={picking === "branch"}
        title={t("branch")}
        options={branches.map(toOption)}
        selected={branch?.id ?? null}
        clearLabel={t("allBranches")}
        searchPlaceholder={t("searchBranches")}
        onClose={() => setPicking(null)}
        onSelect={(key) => {
          setBranchParam(key ?? "");
          setPicking(null);
        }}
        testID="picker-branch"
      />
    </Screen>
  );
}

function toOption(row: Department | Branch): PickerOption {
  return { key: row.id, label: row.name, detail: row.code || undefined };
}

const styles = StyleSheet.create({
  search: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    paddingBottom: space.md,
    gap: space.sm,
  },
  chips: { gap: space.sm, alignItems: "center", paddingRight: space.lg },
  list: { flex: 1, borderTopWidth: StyleSheet.hairlineWidth },
  separator: { height: StyleSheet.hairlineWidth, marginLeft: 72 },
  footer: { padding: space.lg },
  fabSpace: { paddingBottom: 96 },
});
