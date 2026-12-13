import { employeesList, type Employee } from "@orgflow/api-client";
import { SearchX } from "lucide-react-native";
import { router } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, RefreshControl, StyleSheet, View } from "react-native";

import { personDetail } from "../../../src/format";
import { t } from "../../../src/strings";
import { space, useTheme } from "../../../src/theme";
import {
  Button,
  EmptyState,
  ErrorText,
  PersonRow,
  Screen,
  SearchField,
  SkeletonRows,
} from "../../../src/ui";

const PAGE_SIZE = 25;

/** Read-only employee directory; the server filters it to the caller's scope. */
export default function Directory() {
  const theme = useTheme();
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<Employee[]>([]);
  const [page, setPage] = useState(1);
  const [count, setCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const latest = useRef(0);
  const busy = useRef(false);

  const load = useCallback(async (q: string, pageNumber: number) => {
    const ticket = ++latest.current;
    busy.current = true;
    setLoading(true);
    setError("");
    try {
      const result = await employeesList({
        query: { q: q || undefined, page: pageNumber, page_size: PAGE_SIZE },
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
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void load(query, 1), query ? 300 : 0);
    return () => clearTimeout(timer);
  }, [query, load]);

  const more = () => {
    if (!busy.current && rows.length < count) void load(query, page + 1);
  };
  const first = loading && rows.length === 0;

  return (
    <Screen
      title={t("tabPeople")}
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
        <ErrorText>{error}</ErrorText>
      </View>
      {first ? (
        <SkeletonRows />
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(item) => item.id}
          keyboardShouldPersistTaps="handled"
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
    </Screen>
  );
}

const styles = StyleSheet.create({
  search: { paddingHorizontal: space.lg, paddingBottom: space.md, gap: space.sm },
  list: { flex: 1, borderTopWidth: StyleSheet.hairlineWidth },
  separator: { height: StyleSheet.hairlineWidth, marginLeft: 72 },
  footer: { padding: space.lg },
});
