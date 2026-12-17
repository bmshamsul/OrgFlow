import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";

import { searchParties, type Party } from "../salesData";
import { t } from "../strings";
import { Combobox, type ComboOption } from "./Combobox";

/** Chooses a customer or vendor by searching (the list loads when the box opens). */
export function PartyPicker({
  label,
  value,
  onChange,
  role,
  error,
  hint,
  clearable = false,
  hideLabel = false,
  includeInactive = false,
}: {
  label: string;
  value: { id: string; name: string; code?: string } | null;
  onChange: (party: Party | null) => void;
  role?: "customer" | "vendor";
  error?: string;
  hint?: string;
  clearable?: boolean;
  hideLabel?: boolean;
  includeInactive?: boolean;
}) {
  const [text, setText] = useState("");
  const [debounced, setDebounced] = useState("");
  const [wanted, setWanted] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(text.trim()), 150);
    return () => window.clearTimeout(timer);
  }, [text]);
  const results = useQuery({
    enabled: wanted,
    queryKey: ["sales", "parties", "picker", { debounced, role, includeInactive }],
    queryFn: () => searchParties(debounced, role, !includeInactive),
    staleTime: 15_000,
  });
  const found = results.data;
  const options = useMemo<ComboOption[]>(
    () =>
      (found ?? []).map((p) => ({
        value: p.id,
        label: p.name,
        detail: p.code,
        keywords: `${p.code} ${p.legal_name} ${p.email}`,
      })),
    [found],
  );
  const selected = value ? { value: value.id, label: value.name, detail: value.code } : null;
  return (
    <Combobox
      label={label}
      hideLabel={hideLabel}
      options={options}
      value={value?.id ?? ""}
      selected={selected}
      clearable={clearable}
      loading={results.isFetching}
      error={error}
      hint={hint}
      placeholder={t("salSearchParties")}
      onQueryChange={setText}
      onOpen={() => setWanted(true)}
      onChange={(id) => onChange((found ?? []).find((p) => p.id === id) ?? null)}
    />
  );
}
