/** Documents that expire within 30 days or already have, for people with hr.document.view. Each row
 * opens the employee's documents. The server leaves out private types and people out of scope. */
import { router } from "expo-router";
import { FileClock } from "lucide-react-native";
import { StyleSheet, View } from "react-native";

import { Allow } from "../admin/Guard";
import { useFeed } from "../admin/paging";
import { longDay } from "../format";
import { useSession } from "../SessionContext";
import { t } from "../strings";
import { space } from "../theme";
import {
  Button,
  EmptyState,
  ErrorText,
  ListGroup,
  ListRow,
  Screen,
  SectionCard,
  SkeletonRows,
  StatusPill,
} from "../ui";
import { hrAccess } from "./access";
import { PAGE_SIZE, loadExpiringDocuments } from "./api";
import type { HrDocument } from "./model";

export function ExpiringDocuments() {
  const { me } = useSession();
  const access = hrAccess(me);
  const feed = useFeed<HrDocument, number>(
    async (page) => {
      const number = page ?? 1;
      const result = await loadExpiringDocuments(number);
      if (!result.ok) return result;
      const next = number * PAGE_SIZE < result.data.count ? number + 1 : null;
      return { ok: true, data: { rows: result.data.results, next, count: result.data.count } };
    },
    "expiring",
    access.viewDocuments,
  );
  return (
    <Allow when={access.viewDocuments}>
      <Screen testID="hr-expiring">
        <SectionCard padded={false}>
          {feed.loading ? (
            <SkeletonRows count={4} />
          ) : feed.failed ? (
            <View style={styles.pad}>
              <ErrorText testID="hr-expiring-error">{t("loadFailed")}</ErrorText>
              <Button label={t("retry")} kind="outlined" onPress={feed.reload} />
            </View>
          ) : feed.rows.length === 0 ? (
            <EmptyState icon={FileClock} title={t("hrNoExpiring")} testID="hr-expiring-empty" />
          ) : (
            <ListGroup>
              {feed.rows.map((doc) => (
                <ListRow
                  key={doc.id}
                  icon={FileClock}
                  title={doc.employee.full_name ?? doc.title}
                  subtitle={[
                    doc.title,
                    doc.expires_on
                      ? t(doc.expired ? "hrExpiredOn" : "hrExpires", {
                          date: longDay(doc.expires_on) ?? "",
                        })
                      : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  trailing={
                    doc.expired ? <StatusPill label={t("hrExpired")} tone="warning" /> : undefined
                  }
                  onPress={() =>
                    router.push({
                      pathname: "/employee/[id]",
                      params: { id: doc.employee.id, tab: "documents" },
                    })
                  }
                  testID={`hr-expiring-${doc.id}`}
                />
              ))}
            </ListGroup>
          )}
          {feed.hasMore ? (
            <View style={styles.pad}>
              <Button
                label={t("loadMore")}
                kind="outlined"
                busy={feed.loadingMore}
                onPress={feed.more}
                testID="hr-expiring-more"
              />
            </View>
          ) : null}
        </SectionCard>
      </Screen>
    </Allow>
  );
}

const styles = StyleSheet.create({
  pad: { padding: space.lg, gap: space.md },
});
