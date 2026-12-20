/** Me > My HR record: the signed-in person's own HR details (private fields included, because it is
 * their data; only the fields marked editable can be changed), documents, employment history and
 * onboarding tasks. */
import { useLocalSearchParams } from "expo-router";
import { useState } from "react";

import { Allow } from "../admin/Guard";
import { useSession } from "../SessionContext";
import { t } from "../strings";
import { Screen, Snackbar, TabsBar } from "../ui";
import { hrAccess } from "./access";
import { HrDocuments } from "./Documents";
import { HrHistory } from "./History";
import { MyTasks } from "./Onboarding";
import { OwnContact } from "./OwnContact";
import { HrProfile } from "./Profile";

type Tab = "details" | "documents" | "history" | "tasks";

export function MyHr() {
  const { me } = useSession();
  const access = hrAccess(me);
  const { tab: requested } = useLocalSearchParams<{ tab?: string }>();
  const tabs = [
    ...(access.selfProfile
      ? [{ key: "details", label: t("hrTabDetails"), testID: "hr-tab-details" }]
      : []),
    ...(access.selfDocuments
      ? [{ key: "documents", label: t("hrTabDocuments"), testID: "hr-tab-documents" }]
      : []),
    ...(access.selfHistory
      ? [{ key: "history", label: t("hrTabHistory"), testID: "hr-tab-history" }]
      : []),
    ...(access.selfTasks ? [{ key: "tasks", label: t("hrTabTasks"), testID: "hr-tab-tasks" }] : []),
  ];
  const first = tabs[0]?.key as Tab | undefined;
  const [tab, setTab] = useState<Tab | undefined>(
    tabs.some((x) => x.key === requested) ? (requested as Tab) : first,
  );
  const [message, setMessage] = useState("");

  return (
    <Allow when={tabs.length > 0}>
      <Screen
        testID="my-hr"
        overlay={<Snackbar message={message} onDismiss={() => setMessage("")} />}
      >
        <TabsBar value={tab ?? ""} onChange={(key) => setTab(key as Tab)} tabs={tabs} />
        {tab === "details" ? (
          <>
            <OwnContact notify={setMessage} />
            <HrProfile employeeId={null} canSeePrivate notify={setMessage} />
          </>
        ) : tab === "documents" ? (
          <HrDocuments employeeId={null} canManage={false} notify={setMessage} />
        ) : tab === "history" ? (
          <HrHistory employeeId={null} canManage={false} notify={setMessage} />
        ) : tab === "tasks" ? (
          <MyTasks notify={setMessage} />
        ) : null}
      </Screen>
    </Allow>
  );
}
