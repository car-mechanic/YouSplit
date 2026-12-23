import type { CategoryRule } from "./api";
import { RULE_CATEGORY_IGNORE } from "./categories";

/** Category of a row that wins over the recognition. */
export interface CategoryOverride {
  category: string;
  /** Remembered merchant that set it, `null` if the user picked it by hand. */
  ruleId: string | null;
}

/** Overrides of the preview, keyed by `BankTransaction.index`. */
export type CategoryOverrides = ReadonlyMap<number, CategoryOverride>;

/** The user picked a category in the dropdown of a row. */
export function overrideByHand(
  overrides: CategoryOverrides,
  index: number,
  category: string,
): CategoryOverrides {
  return new Map(overrides).set(index, { category, ruleId: null });
}

/**
 * A merchant was remembered. The row it was remembered from (`null` for
 * income) takes the category even if the edited keyword does not match it.
 * Saving a known keyword updates the rule, so its older overrides follow.
 */
export function overrideByRule(
  overrides: CategoryOverrides,
  index: number | null,
  rule: Pick<CategoryRule, "id" | "category">,
): CategoryOverrides {
  const { id: ruleId, category } = rule;
  const next = new Map(withoutRule(overrides, ruleId));
  // The marker is no category of an expense, so it never becomes an override.
  if (category === RULE_CATEGORY_IGNORE) return next;
  for (const [row, override] of overrides) {
    if (override.ruleId === ruleId) next.set(row, { category, ruleId });
  }
  if (index !== null) {
    const current = next.get(index);
    // Remembering a choice made by hand does not make it depend on the rule.
    const sameByHand =
      current?.ruleId === null && current.category === category;
    if (!sameByHand) next.set(index, { category, ruleId });
  }
  return next;
}

/** A remembered merchant was deleted: its overrides go, choices by hand stay. */
export function withoutRule(
  overrides: CategoryOverrides,
  ruleId: string,
): CategoryOverrides {
  return new Map(
    [...overrides].filter(([, override]) => override.ruleId !== ruleId),
  );
}
