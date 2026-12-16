/** Finance setup for people who hold finance.category.manage: expense categories (with the
 * amount above which a receipt is needed and the daily and monthly limits) and the amount above
 * which a claim also goes to the department head. */
import {
  financeCategoriesCreate,
  financeCategoriesDelete,
  financeCategoriesUpdate,
  financeSettingsUpdate,
} from "@orgflow/api-client";
import { Plus, Tag } from "lucide-react-native";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { FormSheet } from "../admin/QuickCreate";
import { errorText, fieldErrors, useLoad, type Outcome } from "../admin/api";
import { useSession } from "../SessionContext";
import { t } from "../strings";
import { space } from "../theme";
import {
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorText,
  Fab,
  ListGroup,
  ListRow,
  Screen,
  SectionCard,
  Skeleton,
  Snackbar,
  SwitchRow,
  TextField,
  Txt,
} from "../ui";
import { fcall, loadCategories, loadSettings } from "./api";
import { isAmount, money, num, type Category } from "./model";

const optional = (value: string): string | null => (value.trim() === "" ? null : value.trim());

function CategoryBody({
  category,
  onDone,
}: {
  category: Category | null;
  onDone: (message: string) => void;
}) {
  const [name, setName] = useState(category?.name ?? "");
  const [code, setCode] = useState(category?.code ?? "");
  const [receipt, setReceipt] = useState(category?.requires_receipt_above ?? "");
  const [daily, setDaily] = useState(category?.daily_limit ?? "");
  const [monthly, setMonthly] = useState(category?.monthly_limit ?? "");
  const [active, setActive] = useState(category?.is_active ?? true);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const [local, setLocal] = useState<Record<string, string>>({});
  const errors = { ...fieldErrors(failure), ...local };

  async function save() {
    setFailure(null);
    const found: Record<string, string> = {};
    for (const [key, value] of [
      ["requires_receipt_above", receipt],
      ["daily_limit", daily],
      ["monthly_limit", monthly],
    ] as const)
      if (value.trim() !== "" && !isAmount(value)) found[key] = t("finAmountInvalid");
    setLocal(found);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    const body = {
      name: name.trim(),
      code: code.trim().toUpperCase(),
      requires_receipt_above: optional(receipt),
      daily_limit: optional(daily),
      monthly_limit: optional(monthly),
      is_active: active,
    };
    const result = category
      ? await fcall<Category>(
          financeCategoriesUpdate({ path: { category_id: category.id }, body: body as never }),
        )
      : await fcall<Category>(financeCategoriesCreate({ body: body as never }));
    setBusy(false);
    if (!result.ok) setFailure(result);
    else onDone(t("finCategorySaved"));
  }

  async function remove() {
    if (!category) return;
    setBusy(true);
    const result = await fcall<unknown>(
      financeCategoriesDelete({ path: { category_id: category.id } }),
    );
    setBusy(false);
    if (!result.ok) {
      setConfirm(false);
      setFailure(result);
      return;
    }
    setConfirm(false);
    onDone(t("finCategoryDeleted"));
  }

  return (
    <>
      <TextField
        label={t("finCategoryName")}
        value={name}
        maxLength={100}
        onChangeText={setName}
        error={errors.name}
        testID="category-name"
      />
      <TextField
        label={t("finCategoryCode")}
        value={code}
        maxLength={20}
        autoCapitalize="characters"
        onChangeText={setCode}
        error={errors.code}
        helper={t("finCategoryCodeHelp")}
        testID="category-code"
      />
      <TextField
        label={t("finReceiptAboveLabel")}
        value={receipt}
        keyboardType="decimal-pad"
        onChangeText={setReceipt}
        error={errors.requires_receipt_above}
        helper={t("finReceiptAboveHelp")}
        testID="category-receipt"
      />
      <TextField
        label={t("finDailyLimit")}
        value={daily}
        keyboardType="decimal-pad"
        onChangeText={setDaily}
        error={errors.daily_limit}
        testID="category-daily"
      />
      <TextField
        label={t("finMonthlyLimit")}
        value={monthly}
        keyboardType="decimal-pad"
        onChangeText={setMonthly}
        error={errors.monthly_limit}
        helper={t("finLimitHelp")}
        testID="category-monthly"
      />
      <SwitchRow
        label={t("finCategoryActive")}
        help={t("finCategoryActiveHelp")}
        value={active}
        onChange={setActive}
        testID="category-active"
      />
      {failure && !failure.ok && !Object.keys(fieldErrors(failure)).length ? (
        <ErrorText testID="category-error">{errorText(failure)}</ErrorText>
      ) : null}
      <Button label={t("save")} busy={busy} onPress={() => void save()} testID="category-save" />
      {category && !category.in_use ? (
        <Button
          label={t("delete")}
          kind="danger"
          onPress={() => setConfirm(true)}
          testID="category-delete"
        />
      ) : null}
      <ConfirmDialog
        visible={confirm}
        title={t("finDeleteCategory")}
        body={t("finDeleteCategoryBody", { name: category?.name ?? "" })}
        confirmLabel={t("delete")}
        danger
        busy={busy}
        onConfirm={() => void remove()}
        onCancel={() => setConfirm(false)}
        testID="category-confirm-delete"
      />
    </>
  );
}

function Threshold({ onSaved }: { onSaved: () => void }) {
  const loaded = useLoad(() => loadSettings(), "finance-settings");
  const [text, setText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const { me } = useSession();
  const currency = me?.organization?.base_currency ?? "";
  const shown = text ?? loaded.data?.large_claim_threshold ?? "";
  const errors = fieldErrors(failure);

  async function save() {
    setFailure(null);
    if (shown.trim() !== "" && !isAmount(shown)) {
      setFailure({
        ok: false,
        status: 400,
        code: "VALIDATION_ERROR",
        message: "",
        details: [
          { field: "large_claim_threshold", code: "INVALID", message: t("finAmountInvalid") },
        ],
      });
      return;
    }
    setBusy(true);
    const result = await fcall<unknown>(
      financeSettingsUpdate({ body: { large_claim_threshold: optional(shown) } as never }),
    );
    setBusy(false);
    if (!result.ok) setFailure(result);
    else {
      setText(null);
      loaded.reload();
      onSaved();
    }
  }

  return (
    <SectionCard title={t("finLargeClaims")} testID="finance-settings">
      {!loaded.data && loaded.loading ? (
        <Skeleton height={56} />
      ) : (
        <View style={styles.stack}>
          <Txt variant="secondary" tone="secondary">
            {t("finLargeClaimsHelp")}
          </Txt>
          <TextField
            label={t("finLargeClaimAmount", { currency })}
            value={shown}
            keyboardType="decimal-pad"
            onChangeText={setText}
            error={errors.large_claim_threshold}
            testID="settings-threshold"
          />
          {failure && !failure.ok && !errors.large_claim_threshold ? (
            <ErrorText>{errorText(failure)}</ErrorText>
          ) : null}
          <Button
            label={t("save")}
            busy={busy}
            disabled={text === null}
            onPress={() => void save()}
            testID="settings-save"
          />
        </View>
      )}
    </SectionCard>
  );
}

export function Categories() {
  const loaded = useLoad(() => loadCategories(true), "categories-admin");
  const [editing, setEditing] = useState<{ category: Category | null } | null>(null);
  const [message, setMessage] = useState("");
  const rows = loaded.data ?? [];
  const { me } = useSession();
  const currency = me?.organization?.base_currency ?? "";
  return (
    <Screen
      testID="categories"
      refreshing={false}
      onRefresh={loaded.reload}
      overlay={
        <>
          <Fab
            label={t("finNewCategory")}
            icon={Plus}
            onPress={() => setEditing({ category: null })}
            testID="category-new"
          />
          <Snackbar message={message} onDismiss={() => setMessage("")} testID="categories-flash" />
        </>
      }
    >
      <Threshold onSaved={() => setMessage(t("finSettingsSaved"))} />
      <SectionCard title={t("finCategories")} padded={false}>
        {!loaded.data ? (
          loaded.failed ? (
            <View style={styles.pad}>
              <ErrorText>{t("loadFailed")}</ErrorText>
              <Button label={t("retry")} kind="outlined" onPress={loaded.reload} />
            </View>
          ) : (
            <View style={styles.pad}>
              <Skeleton height={56} />
            </View>
          )
        ) : rows.length === 0 ? (
          <EmptyState icon={Tag} title={t("finNoCategories")} testID="categories-empty" />
        ) : (
          <ListGroup>
            {rows.map((c) => (
              <ListRow
                key={c.id}
                icon={Tag}
                title={`${c.name} (${c.code})`}
                subtitle={[
                  c.is_active ? null : t("finInactive"),
                  c.requires_receipt_above !== null
                    ? t("finReceiptAbove", { amount: money(c.requires_receipt_above, currency) })
                    : null,
                  num(c.daily_limit) > 0
                    ? t("finDailyShort", { amount: money(c.daily_limit, currency) })
                    : null,
                  num(c.monthly_limit) > 0
                    ? t("finMonthlyShort", { amount: money(c.monthly_limit, currency) })
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                onPress={() => setEditing({ category: c })}
                testID={`category-${c.code}`}
              />
            ))}
          </ListGroup>
        )}
      </SectionCard>
      <FormSheet
        visible={editing !== null}
        title={editing?.category ? t("finEditCategory") : t("finNewCategory")}
        onClose={() => setEditing(null)}
        testID="category-sheet"
      >
        {editing ? (
          <CategoryBody
            key={editing.category?.id ?? "new"}
            category={editing.category}
            onDone={(text) => {
              setEditing(null);
              setMessage(text);
              loaded.reload();
            }}
          />
        ) : null}
      </FormSheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  pad: { padding: space.lg, gap: space.md },
  stack: { gap: space.md },
});
