import { employeesList, type Employee } from "@orgflow/api-client";
import { router } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";

import { t } from "../../../src/strings";
import { Button, ErrorText, Field, colors } from "../../../src/ui";

const PAGE_SIZE = 25;

/** Read-only employee directory; the server filters it to the caller's scope. */
export default function Directory() {
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<Employee[]>([]);
  const [page, setPage] = useState(1);
  const [count, setCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const latest = useRef(0);

  const load = useCallback(async (q: string, pageNumber: number) => {
    const ticket = ++latest.current;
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
      if (ticket === latest.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void load(query, 1), query ? 300 : 0);
    return () => clearTimeout(timer);
  }, [query, load]);

  return (
    <View style={styles.container}>
      <View style={styles.search}>
        <Field
          label={t("search")}
          value={query}
          onChangeText={setQuery}
          autoCapitalize="none"
          testID="directory-search"
        />
        <ErrorText>{error}</ErrorText>
      </View>
      <FlatList
        data={rows}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${item.full_name}, ${item.job_title || item.employee_code}`}
            onPress={() => router.push({ pathname: "/directory/[id]", params: { id: item.id } })}
            style={styles.item}
            testID={`employee-${item.employee_code}`}
          >
            <Text style={styles.name}>{item.full_name}</Text>
            <Text style={styles.meta}>
              {[item.job_title, item.department?.name, item.branch?.name]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          </Pressable>
        )}
        ListEmptyComponent={
          loading ? undefined : <Text style={styles.empty}>{t("noResults")}</Text>
        }
        ListFooterComponent={
          rows.length < count ? (
            <View style={styles.footer}>
              <Button
                label={t("loadMore")}
                kind="secondary"
                busy={loading}
                onPress={() => void load(query, page + 1)}
              />
            </View>
          ) : undefined
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  search: { padding: 16, gap: 8 },
  item: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  name: { fontSize: 16, fontWeight: "600", color: colors.text },
  meta: { fontSize: 14, color: colors.muted },
  empty: { padding: 16, color: colors.muted },
  footer: { padding: 16 },
});
