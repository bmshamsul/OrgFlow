/** "My HR record": the signed-in person's own HR details, documents, history and tasks. Everything
 * here is their own data; what they may change is set per field by the administrator. */
import { UserRound } from "lucide-react";
import { useState } from "react";

import { DocumentsPanel, HistoryPanel, MyTasksPanel } from "../components/HrTabs";
import { HrProfileSections, useHrProfile } from "../components/HrSections";
import { Tabs } from "../components/Tabs";
import { EmptyState, ErrorBanner, Loading, Page, SectionCard } from "../components/ui";
import { hrOn } from "../hrData";
import { useSession } from "../session";
import { t } from "../strings";
import { NotFound } from "./Status";

function Details() {
  const profile = useHrProfile("me", true);
  if (profile.isPending) return <Loading />;
  if (profile.error) return <ErrorBanner error={profile.error} />;
  if (profile.data.sections.length === 0)
    return (
      <SectionCard>
        <EmptyState icon={UserRound} title={t("hrNoHrSections")} />
      </SectionCard>
    );
  return (
    <div className="tab-stack">
      <HrProfileSections who="me" place="personal" enabled />
      <HrProfileSections who="me" place="job" enabled />
    </div>
  );
}

export function MyHr() {
  const { me } = useSession();
  const [tab, setTab] = useState("details");
  if (!hrOn(me) || !me?.employee) return <NotFound />;
  const tabs = [
    ...(hrOn(me, "profiles")
      ? [{ key: "details", label: t("hrTabDetails"), panel: <Details /> }]
      : []),
    ...(hrOn(me, "documents")
      ? [
          {
            key: "documents",
            label: t("hrTabDocuments"),
            panel: <DocumentsPanel who="me" canManage={false} />,
          },
        ]
      : []),
    ...(hrOn(me, "onboarding")
      ? [{ key: "tasks", label: t("hrTabMyTasks"), panel: <MyTasksPanel /> }]
      : []),
    ...(hrOn(me, "history")
      ? [
          {
            key: "history",
            label: t("hrTabHistory"),
            panel: <HistoryPanel who="me" canManage={false} />,
          },
        ]
      : []),
  ];
  if (tabs.length === 0) return <NotFound />;
  return (
    <Page title={t("hrMineTitle")} description={t("hrMineDescription")}>
      <Tabs label={t("hrMineTabs")} tabs={tabs} active={tab} onChange={setTab} />
    </Page>
  );
}
