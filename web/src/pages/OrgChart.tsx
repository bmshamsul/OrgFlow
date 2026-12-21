import { employeesGet, employeesList, type Employee } from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronUp, Share2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";

import { call } from "../api";
import { Avatar } from "../components/Avatar";
import { EmployeePicker, type PersonRef } from "../components/EmployeePicker";
import { Button, EmptyState, ErrorBanner, Loading, Page, SectionCard } from "../components/ui";
import { t } from "../strings";
import { OrganizationTabs } from "../components/SectionTabs";

function Card({
  person,
  expanded,
  focused,
  onToggle,
}: {
  person: Employee;
  expanded: boolean;
  focused: boolean;
  onToggle: () => void;
}) {
  const count = person.reports_count;
  const Icon = expanded ? ChevronUp : ChevronDown;
  return (
    <div id={`oc-${person.id}`} className={`oc-card${focused ? " oc-focused" : ""}`}>
      <Avatar name={person.full_name} seed={person.id} size={40} />
      <div className="oc-text">
        <Link to={`/employees/${person.id}`} className="oc-name">
          {person.full_name}
        </Link>
        <span className="oc-title">{person.job_title || "—"}</span>
        {person.department ? <span className="oc-dept">{person.department.name}</span> : null}
      </div>
      {count > 0 ? (
        <Button
          className="oc-toggle"
          aria-expanded={expanded}
          aria-label={
            expanded
              ? t("hideReports", { name: person.full_name })
              : t("showReports", { count, name: person.full_name })
          }
          onClick={onToggle}
        >
          {count === 1 ? t("reportsButtonOne") : t("reportsButton", { count })}
          <Icon size={14} aria-hidden="true" />
        </Button>
      ) : null}
    </div>
  );
}

function Node({
  person,
  open,
  focus,
  toggle,
}: {
  person: Employee;
  open: Set<string>;
  focus: string | null;
  toggle: (id: string) => void;
}) {
  const expanded = open.has(person.id) && person.reports_count > 0;
  const reports = useQuery({
    queryKey: ["employees", { manager: person.id, chart: true }],
    queryFn: () => call(employeesList({ query: { manager: person.id, page_size: 100 } })),
    enabled: expanded,
    retry: false,
  });
  return (
    <li>
      <Card
        person={person}
        expanded={expanded}
        focused={focus === person.id}
        onToggle={() => toggle(person.id)}
      />
      {expanded ? (
        reports.isPending ? (
          <span className="oc-loading muted">{t("loading")}</span>
        ) : (
          <ul>
            {(reports.data?.results ?? []).map((child) => (
              <Node key={child.id} person={child} open={open} focus={focus} toggle={toggle} />
            ))}
          </ul>
        )
      ) : null}
    </li>
  );
}

/** Top-down chart of the people the viewer may see, starting at the top of their part of the chart. */
export function OrgChart() {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [focus, setFocus] = useState<string | null>(null);
  const [picked, setPicked] = useState<PersonRef | null>(null);
  const [searchError, setSearchError] = useState<unknown>(null);
  const top = useQuery({
    queryKey: ["employees", { manager: "top" }],
    queryFn: () => call(employeesList({ query: { manager: "top", page_size: 100 } })),
  });

  // A single person at the top opens by default, so the chart is not a lone card.
  const only = top.data?.results.length === 1 ? top.data.results[0] : undefined;
  const [seeded, setSeeded] = useState(false);
  if (only && !seeded) {
    setSeeded(true);
    if (only.reports_count > 0) setOpen(new Set([only.id]));
  }

  const toggle = useCallback((id: string) => {
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  async function find(person: PersonRef | null) {
    setPicked(person);
    setSearchError(null);
    if (!person) {
      setFocus(null);
      return;
    }
    try {
      // Walk the manager links upwards; the chain stops where the viewer's access stops.
      const chain = new Set<string>();
      let cursor: string | null = person.id;
      for (let depth = 0; cursor && depth < 40; depth += 1) {
        const current: Employee = await call(employeesGet({ path: { employee_id: cursor } }));
        if (current.manager) chain.add(current.manager.id);
        cursor = current.manager?.id ?? null;
      }
      setOpen((current) => new Set([...current, ...chain]));
      setFocus(person.id);
    } catch (error) {
      setSearchError(error);
    }
  }

  useEffect(() => {
    if (!focus) return;
    const timer = window.setTimeout(() => {
      document
        .getElementById(`oc-${focus}`)
        ?.scrollIntoView?.({ block: "center", inline: "center", behavior: "smooth" });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [focus, open]);

  return (
    <Page title={t("orgChart")} description={t("orgChartDescription")}>
      <OrganizationTabs />
      <SectionCard>
        <div className="oc-search">
          <EmployeePicker
            label={t("orgChartSearch")}
            value={picked}
            onChange={(person) => void find(person)}
          />
          {focus && picked ? (
            <p className="muted" role="status">
              {t("focusedPerson", { name: picked.full_name })}{" "}
              <Button
                kind="ghost"
                onClick={() => {
                  setFocus(null);
                  setPicked(null);
                }}
              >
                {t("clearFocus")}
              </Button>
            </p>
          ) : null}
        </div>
        <ErrorBanner error={searchError ?? top.error} />
      </SectionCard>
      {top.isPending ? <Loading /> : null}
      {top.data && top.data.results.length === 0 ? (
        <SectionCard>
          <EmptyState icon={Share2} title={t("noResults")} body={t("orgChartEmpty")} />
        </SectionCard>
      ) : null}
      {top.data && top.data.results.length > 0 ? (
        <div className="oc-scroll" role="region" aria-label={t("orgChart")} tabIndex={0}>
          <div className="oc">
            <ul>
              {top.data.results.map((person) => (
                <Node key={person.id} person={person} open={open} focus={focus} toggle={toggle} />
              ))}
            </ul>
          </div>
        </div>
      ) : null}
    </Page>
  );
}
