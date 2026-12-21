/** "My HR record": the signed-in person's own HR details, documents, history and tasks. Everything
 * here is their own data; what they may change is set per field by the administrator. */
import { UserRound } from "lucide-react";
import { Navigate, useSearchParams } from "react-router";

import { EquipmentPanel } from "../components/HrEquipment";
import { DocumentsPanel, HistoryPanel, MyTasksPanel } from "../components/HrTabs";
import { HrProfileSections, useHrProfile } from "../components/HrSections";
import { OwnContactCard } from "../components/OwnContact";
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
      <div className="tab-stack">
        <OwnContactCard />
        <SectionCard>
          <EmptyState icon={UserRound} title={t("hrNoHrSections")} />
        </SectionCard>
      </div>
    );
  return (
    <div className="tab-stack">
      <OwnContactCard />
      <HrProfileSections who="me" place="personal" enabled />
      <HrProfileSections who="me" place="job" enabled />
    </div>
  );
}

export function MyHr() {
  const { me } = useSession();
  const [params, setParams] = useSearchParams();
  // An account without an employee record has no details, documents or history, but may still
  // hold onboarding tasks assigned to it.
  const own = Boolean(me?.employee);
  if (!hrOn(me) || !(own || hrOn(me, "onboarding"))) return <NotFound />;
  const tabs = [
    ...(own && hrOn(me, "profiles")
      ? [{ key: "details", label: t("hrTabDetails"), panel: <Details /> }]
      : []),
    ...(own && hrOn(me, "documents")
      ? [
          {
            key: "documents",
            label: t("hrTabDocuments"),
            panel: <DocumentsPanel who="me" canManage={false} />,
          },
        ]
      : []),
    ...(own && hrOn(me, "profiles")
      ? [
          {
            key: "equipment",
            label: t("hrTabEquipment"),
            panel: <EquipmentPanel who="me" canManage={false} />,
          },
        ]
      : []),
    ...(hrOn(me, "onboarding")
      ? [{ key: "tasks", label: t("hrTabMyTasks"), panel: <MyTasksPanel /> }]
      : []),
    ...(own && hrOn(me, "history")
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
      <Tabs
        label={t("hrMineTabs")}
        tabs={tabs}
        active={params.get("tab") ?? tabs[0]!.key}
        onChange={(key) => setParams({ tab: key }, { replace: true })}
      />
    </Page>
  );
}

/** The /my-hr address: a linked account opens its own profile (My HR record is part of it now);
 * an onboarding helper without an employee record keeps this page. */
export function MyHrRoute() {
  const { me } = useSession();
  const [params] = useSearchParams();
  if (me?.employee) {
    const tab = params.get("tab");
    const map: Record<string, string> = { tasks: "mytasks", details: "" };
    const next = tab === null ? "" : (map[tab] ?? tab);
    return <Navigate to={`/employees/${me.employee.id}${next ? `?tab=${next}` : ""}`} replace />;
  }
  return <MyHr />;
}
