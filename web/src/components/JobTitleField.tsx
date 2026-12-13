import { jobTitlesList } from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";

import { call } from "../api";
import { t } from "../strings";
import { Combobox } from "./Combobox";

/** Job title chosen from the organization's list; a new title can be typed and is added to the
 * list for everyone when the employee is saved. */
export function JobTitleField({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: (value: string) => void;
  error?: string;
}) {
  const titles = useQuery({
    queryKey: ["job-titles"],
    queryFn: () => call(jobTitlesList()),
    // Fresh each time a form opens: titles added by others appear at once.
    staleTime: 0,
  });
  const options = (titles.data?.results ?? []).map((name) => ({ value: name, label: name }));
  return (
    <Combobox
      label={t("jobTitle")}
      options={options}
      value={value}
      onChange={onChange}
      selected={value ? { value, label: value } : null}
      placeholder={t("jobTitlePlaceholder")}
      hint={t("jobTitleHint")}
      error={error}
      clearable
      loading={titles.isPending}
      createLabel={(text) => t("addJobTitle", { name: text })}
      emptyText={t("jobTitleEmpty")}
    />
  );
}
