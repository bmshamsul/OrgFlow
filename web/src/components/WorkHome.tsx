import { requisitionsMyList, tasksMyList } from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { call } from "../api";
import { TaskRow } from "./TaskBits";
import { WorkStatus } from "./WorkBits";
import { SectionCard } from "./ui";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { as, useOn, type Page, type Requisition, type Task } from "../workData";

function TasksDueToday() {
  const tasks = useQuery({
    queryKey: ["tasks", "mine", "home-today"],
    queryFn: () =>
      call(tasksMyList({ query: { view: "today", page: 1, page_size: 5 } })).then((r) =>
        as<Page<Task>>(r),
      ),
    retry: false,
  });
  return (
    <SectionCard title={t("homeTasksToday")}>
      {tasks.isPending ? (
        <p className="muted">{t("loading")}</p>
      ) : (tasks.data?.results ?? []).length === 0 ? (
        <p className="muted">{t("homeTasksNone")}</p>
      ) : (
        <ul className="list task-list">
          {tasks.data?.results.map((task) => (
            <TaskRow key={task.id} task={task} />
          ))}
        </ul>
      )}
      <p className="card-footnote">
        <Link to="/tasks">{t("homeTasksOpen")}</Link>
      </p>
    </SectionCard>
  );
}

function PendingRequisitions() {
  const list = useQuery({
    queryKey: ["requisitions", "mine", "home-pending"],
    queryFn: () =>
      call(requisitionsMyList({ query: { status: "submitted", page: 1, page_size: 5 } })).then(
        (r) => as<Page<Requisition>>(r),
      ),
    retry: false,
  });
  // The card exists only while something waits; an empty card on Home is noise.
  if (!list.data || list.data.count === 0) return null;
  return (
    <SectionCard title={t("homeRequisitionsPending")}>
      <ul className="list">
        {list.data.results.map((r) => (
          <li key={r.id}>
            <Link to={`/requisitions/${r.id}`}>
              {r.number} · {r.title}
            </Link>
            <WorkStatus status={r.status} />
          </li>
        ))}
      </ul>
      <p className="card-footnote">
        <Link to="/requisitions">{t("homeRequisitionsOpen", { count: list.data.count })}</Link>
      </p>
    </SectionCard>
  );
}

/** Home cards of Phase 4: tasks due today and requisitions still waiting for a decision. */
export function WorkHomeCards() {
  const { me } = useSession();
  const tasksOn = useOn("tasks", "tasks") && can(me, "tasks.task.create");
  const reqOn = useOn("requisitions", "requests") && can(me, "requisitions.request.create");
  if (!tasksOn && !reqOn) return null;
  return (
    <div className="grid-2 work-home">
      {tasksOn ? <TasksDueToday /> : null}
      {reqOn ? <PendingRequisitions /> : null}
    </div>
  );
}
