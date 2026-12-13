/** Chooses an employee: suggestions first (each with its reason), then anyone the caller can search. */
import { employeesList, type SuggestedPerson } from "@orgflow/api-client";
import { useEffect, useMemo, useRef, useState } from "react";

import { t, type MessageKey } from "../strings";
import { PickerField, Picker, type PickerOption } from "../ui";
import { call } from "./api";

export type PersonRef = { id: string; full_name: string; employee_code?: string };
export type Suggestion = { person: SuggestedPerson; reason: string };

const REASONS: Record<string, MessageKey> = {
  team_manager: "reason.team_manager",
  department_head_here: "reason.department_head_here",
  branch_head: "reason.branch_head",
  department_head: "reason.department_head",
  parent_department_head: "reason.parent_department_head",
};

export function suggestionsOf(
  list: { employee: SuggestedPerson; reason: string }[] | undefined,
): Suggestion[] {
  return (list ?? []).map((s) => ({ person: s.employee, reason: reasonText(s.reason) }));
}

export const reasonText = (reason: string): string =>
  REASONS[reason] ? t(REASONS[reason] as MessageKey) : "";

const detailOf = (parts: (string | undefined)[]) => parts.filter(Boolean).join(" · ");

export function PersonPicker({
  label,
  value,
  onChange,
  suggestions = [],
  suggestionsTitle,
  exclude,
  error,
  helper,
  clearLabel,
  placeholder,
  testID,
}: {
  label: string;
  value: PersonRef | null;
  onChange: (person: PersonRef | null) => void;
  suggestions?: Suggestion[];
  suggestionsTitle?: string;
  /** Never offered (the employee being placed). */
  exclude?: string;
  error?: string;
  helper?: string;
  /** Row that clears the choice ("No manager"). */
  clearLabel?: string;
  placeholder?: string;
  testID: string;
}) {
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState<(PersonRef & { detail?: string })[] | null>(null);
  const [searching, setSearching] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ticket = useRef(0);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const options = useMemo<PickerOption[]>(() => {
    if (found) {
      return found
        .filter((p) => p.id !== exclude)
        .map((p) => ({ key: p.id, label: p.full_name, detail: p.detail }));
    }
    const heading = suggestionsTitle ?? t("suggested");
    return suggestions
      .filter((s) => s.person.id !== exclude)
      .map((s) => ({
        key: s.person.id,
        label: s.person.full_name,
        detail: detailOf([s.reason, s.person.job_title]),
        group: heading,
      }));
  }, [found, suggestions, suggestionsTitle, exclude]);

  function search(query: string) {
    if (timer.current) clearTimeout(timer.current);
    const text = query.trim();
    if (!text) {
      ticket.current += 1;
      setFound(null);
      setSearching(false);
      return;
    }
    setSearching(true);
    timer.current = setTimeout(() => {
      const mine = ++ticket.current;
      void call(employeesList({ query: { q: text, status: "active", page_size: 25 } })).then(
        (result) => {
          if (mine !== ticket.current) return;
          setSearching(false);
          if (!result.ok) return setFound([]);
          setFound(
            result.data.results.map((e) => ({
              id: e.id,
              full_name: e.full_name,
              employee_code: e.employee_code,
              detail: detailOf([e.job_title, e.department?.name]),
            })),
          );
        },
      );
    }, 250);
  }

  function choose(key: string | null) {
    setOpen(false);
    setFound(null);
    if (!key) return onChange(null);
    const fromSuggestion = suggestions.find((s) => s.person.id === key)?.person;
    const fromSearch = found?.find((p) => p.id === key);
    onChange({
      id: key,
      full_name: fromSuggestion?.full_name ?? fromSearch?.full_name ?? "",
      employee_code: fromSuggestion?.employee_code ?? fromSearch?.employee_code,
    });
  }

  return (
    <>
      <PickerField
        label={label}
        value={value?.full_name}
        placeholder={placeholder ?? t("choosePerson")}
        onPress={() => setOpen(true)}
        error={error}
        helper={helper}
        testID={testID}
      />
      <Picker
        visible={open}
        title={label}
        options={options}
        selected={value?.id ?? null}
        clearLabel={clearLabel}
        searchable
        onSearch={search}
        loading={searching}
        searchPlaceholder={t("search")}
        emptyText={t("typeToSearchPeople")}
        onClose={() => {
          setOpen(false);
          setFound(null);
        }}
        onSelect={choose}
        testID={`${testID}-picker`}
      />
    </>
  );
}
