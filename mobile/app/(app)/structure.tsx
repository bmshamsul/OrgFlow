import { branchesList, departmentsList, type Branch, type Department } from "@orgflow/api-client";
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { t } from "../../src/strings";
import { Button, ErrorText, Loading, Screen, Title, colors } from "../../src/ui";

/** Departments as a tree and branches as a list, read-only (ORG-03, ORG-04, ORG-06 department
 * tree). Changes are made on the web. */
export function departmentTree(rows: Department[]): { department: Department; depth: number }[] {
  const known = new Set(rows.map((d) => d.id));
  const children = (parent: string | null) =>
    rows
      .filter((d) =>
        parent === null ? !d.parent_id || !known.has(d.parent_id) : d.parent_id === parent,
      )
      .sort((a, b) => a.name.localeCompare(b.name));
  const result: { department: Department; depth: number }[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const d of children(parent)) {
      result.push({ department: d, depth });
      walk(d.id, depth + 1);
    }
  };
  walk(null, 0);
  return result;
}

export default function StructureScreen() {
  const [departments, setDepartments] = useState<Department[] | null>(null);
  const [branches, setBranches] = useState<Branch[] | null>(null);
  const [error, setError] = useState("");

  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    Promise.all([
      departmentsList({ query: { page_size: 100 } }),
      branchesList({ query: { page_size: 100 } }),
    ])
      .then(([d, b]) => {
        if (!active) return;
        if (d.data && b.data) {
          setDepartments(d.data.results);
          setBranches(b.data.results);
        } else setError(t("loadFailed"));
      })
      .catch(() => active && setError(t("loadFailed")));
    return () => {
      active = false;
    };
  }, [attempt]);

  const retry = () => {
    setError("");
    setAttempt((n) => n + 1);
  };

  if (error) {
    return (
      <Screen>
        <ErrorText>{error}</ErrorText>
        <Button label={t("retry")} kind="secondary" onPress={retry} />
      </Screen>
    );
  }
  if (!departments || !branches) return <Loading />;
  return (
    <Screen>
      <Title>{t("departments")}</Title>
      {departmentTree(departments).map(({ department, depth }) => (
        <View
          key={department.id}
          style={[styles.row, { paddingLeft: 12 + depth * 16 }]}
          accessible
          accessibilityLabel={department.name}
          testID={`department-${department.code || department.id}`}
        >
          <Text style={styles.name}>
            {department.name}
            {department.is_active ? "" : ` (${t("inactive")})`}
          </Text>
        </View>
      ))}
      <Title>{t("branches")}</Title>
      {branches.map((branch) => (
        <View
          key={branch.id}
          style={styles.row}
          accessible
          accessibilityLabel={`${branch.name}${branch.city ? `, ${branch.city}` : ""}`}
          testID={`branch-${branch.code || branch.id}`}
        >
          <Text style={styles.name}>{branch.name}</Text>
          {branch.city ? <Text style={styles.meta}>{branch.city}</Text> : null}
        </View>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: {
    paddingVertical: 10,
    paddingRight: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  name: { fontSize: 16, color: colors.text },
  meta: { fontSize: 14, color: colors.muted },
});
