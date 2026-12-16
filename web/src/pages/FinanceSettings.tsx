import {
  financeCategoriesCreate,
  financeCategoriesDelete,
  financeCategoriesUpdate,
  financeSettingsGet,
  financeSettingsUpdate,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Tags, Trash2 } from "lucide-react";
import { useState } from "react";

import { ApiError, call } from "../api";
import { ConfirmDialog } from "../components/Dialog";
import { useToast } from "../components/Toast";
import {
  ActivePill,
  Button,
  Checkbox,
  EmptyState,
  ErrorBanner,
  Loading,
  Page,
  SectionCard,
  TableWrap,
  TextField,
} from "../components/ui";
import { useCategories, useFinanceOn, useMoney, type Category } from "../financeData";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { NotFound } from "./Status";

type Draft = {
  id: string | null;
  name: string;
  code: string;
  receipt: string;
  daily: string;
  monthly: string;
  active: boolean;
};
const blank: Draft = {
  id: null,
  name: "",
  code: "",
  receipt: "",
  daily: "",
  monthly: "",
  active: true,
};

function Threshold() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const current = useQuery({
    queryKey: ["finance", "settings"],
    queryFn: () => call(financeSettingsGet()),
  });
  const [value, setValue] = useState<string | null>(null);
  const shown = value ?? current.data?.large_claim_threshold ?? "";
  const save = useMutation({
    mutationFn: () =>
      call(
        financeSettingsUpdate({
          body: { large_claim_threshold: (shown.trim() === "" ? null : shown.trim()) as never },
        }),
      ),
    onSuccess: () => {
      toast(t("finThresholdSaved"));
      setValue(null);
      void queryClient.invalidateQueries({ queryKey: ["finance", "settings"] });
    },
  });
  const errors = save.error instanceof ApiError ? save.error.fieldErrors() : {};
  return (
    <SectionCard title={t("finThreshold")} description={t("finThresholdHelp")}>
      {current.isPending ? (
        <Loading />
      ) : (
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate();
          }}
        >
          <TextField
            label={t("finThresholdLabel")}
            inputMode="decimal"
            value={shown}
            onChange={(e) => setValue(e.target.value)}
            error={errors["large_claim_threshold"]}
          />
          <ErrorBanner error={save.error && !errors["large_claim_threshold"] ? save.error : null} />
          <div className="form-actions">
            <Button kind="primary" type="submit" busy={save.isPending}>
              {t("save")}
            </Button>
          </div>
        </form>
      )}
    </SectionCard>
  );
}

/** Expense categories and the large-claim amount (``finance.category.manage``). */
export function FinanceSettings() {
  const on = useFinanceOn("expenses");
  const { me } = useSession();
  const toast = useToast();
  const money = useMoney();
  const queryClient = useQueryClient();
  const allowed = on && can(me, "finance.category.manage");
  const categories = useCategories(allowed, true);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [deleting, setDeleting] = useState<Category | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["finance"] });
  const save = useMutation({
    mutationFn: (d: Draft) => {
      const body = {
        name: d.name,
        code: d.code,
        requires_receipt_above: (d.receipt.trim() || null) as never,
        daily_limit: (d.daily.trim() || null) as never,
        monthly_limit: (d.monthly.trim() || null) as never,
        is_active: d.active,
      };
      return d.id
        ? call(financeCategoriesUpdate({ path: { category_id: d.id }, body }))
        : call(financeCategoriesCreate({ body }));
    },
    onSuccess: () => {
      toast(t("finCategorySaved"));
      setDraft(null);
      void refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (c: Category) => call(financeCategoriesDelete({ path: { category_id: c.id } })),
    onSuccess: () => {
      toast(t("finCategoryDeleted"));
      setDeleting(null);
      void refresh();
    },
  });
  if (!allowed) return <NotFound />;
  const rows = categories.data ?? [];
  const errors = save.error instanceof ApiError ? save.error.fieldErrors() : {};
  const edit = (c: Category) => {
    save.reset();
    setDraft({
      id: c.id,
      name: c.name,
      code: c.code,
      receipt: c.requires_receipt_above ?? "",
      daily: c.daily_limit ?? "",
      monthly: c.monthly_limit ?? "",
      active: c.is_active,
    });
  };
  return (
    <Page title={t("finSettings")} description={t("finSettingsDescription")}>
      <SectionCard
        className="fin-card-wrap"
        title={t("finCategories")}
        flush
        actions={
          <Button
            icon={Plus}
            onClick={() => {
              save.reset();
              setDraft(blank);
            }}
          >
            {t("finCategoryAdd")}
          </Button>
        }
      >
        <ErrorBanner error={categories.error} />
        {categories.isPending ? (
          <Loading />
        ) : rows.length === 0 ? (
          <EmptyState icon={Tags} title={t("finCategoryNone")} body={t("finCategoryNoneBody")} />
        ) : (
          <TableWrap label={t("finCategories")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">{t("finCategoryName")}</th>
                  <th scope="col">{t("finCategoryCode")}</th>
                  <th scope="col" className="cell-num">
                    {t("finCategoryReceiptAbove")}
                  </th>
                  <th scope="col" className="cell-num">
                    {t("finCategoryDaily")}
                  </th>
                  <th scope="col" className="cell-num">
                    {t("finCategoryMonthly")}
                  </th>
                  <th scope="col">{t("status")}</th>
                  <th scope="col">
                    <span className="sr-only">{t("actions")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.id}>
                    <th scope="row">{c.name}</th>
                    <td>{c.code}</td>
                    <td className="cell-num">
                      {c.requires_receipt_above
                        ? money(c.requires_receipt_above)
                        : t("finCategoryNoLimit")}
                    </td>
                    <td className="cell-num">
                      {c.daily_limit ? money(c.daily_limit) : t("finCategoryNoLimit")}
                    </td>
                    <td className="cell-num">
                      {c.monthly_limit ? money(c.monthly_limit) : t("finCategoryNoLimit")}
                    </td>
                    <td>
                      <ActivePill active={c.is_active} />
                    </td>
                    <td>
                      <div className="pay-actions">
                        <Button icon={Pencil} onClick={() => edit(c)}>
                          {t("edit")}
                          <span className="sr-only"> {c.name}</span>
                        </Button>
                        {!c.in_use ? (
                          <Button
                            kind="ghost"
                            icon={Trash2}
                            onClick={() => {
                              remove.reset();
                              setDeleting(c);
                            }}
                          >
                            {t("delete")}
                            <span className="sr-only"> {c.name}</span>
                          </Button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </SectionCard>
      <Threshold />
      <ConfirmDialog
        open={draft !== null}
        title={draft?.id ? t("finCategoryEdit") : t("finCategoryAdd")}
        confirmLabel={t("save")}
        busy={save.isPending}
        onConfirm={() => draft && save.mutate(draft)}
        onCancel={() => setDraft(null)}
        error={<ErrorBanner error={save.error} />}
      >
        {draft ? (
          <div className="stack">
            <TextField
              label={t("finCategoryName")}
              value={draft.name}
              maxLength={100}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              error={errors["name"]}
            />
            <TextField
              label={t("finCategoryCode")}
              hint={t("finCategoryCodeHint")}
              value={draft.code}
              maxLength={20}
              onChange={(e) => setDraft({ ...draft, code: e.target.value.toUpperCase() })}
              error={errors["code"]}
            />
            <TextField
              label={t("finCategoryReceiptAbove")}
              inputMode="decimal"
              value={draft.receipt}
              onChange={(e) => setDraft({ ...draft, receipt: e.target.value })}
              error={errors["requires_receipt_above"]}
            />
            <TextField
              label={t("finCategoryDaily")}
              inputMode="decimal"
              value={draft.daily}
              onChange={(e) => setDraft({ ...draft, daily: e.target.value })}
              error={errors["daily_limit"]}
            />
            <TextField
              label={t("finCategoryMonthly")}
              inputMode="decimal"
              value={draft.monthly}
              onChange={(e) => setDraft({ ...draft, monthly: e.target.value })}
              error={errors["monthly_limit"]}
            />
            <Checkbox
              label={t("finCategoryActive")}
              checked={draft.active}
              onChange={(e) => setDraft({ ...draft, active: e.target.checked })}
            />
          </div>
        ) : null}
      </ConfirmDialog>
      <ConfirmDialog
        open={deleting !== null}
        title={t("finCategoryDeleteTitle")}
        body={t("finCategoryDeleteBody")}
        confirmLabel={t("delete")}
        danger
        busy={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting)}
        onCancel={() => setDeleting(null)}
        error={<ErrorBanner error={remove.error} />}
      />
    </Page>
  );
}
