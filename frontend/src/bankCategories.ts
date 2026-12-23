import type { BankTransaction, Expense } from "./api";
import {
  categoryOptions,
  FALLBACK_CATEGORY,
  RULE_CATEGORY_FOOD,
  RULE_CATEGORY_IGNORE,
} from "./categories";

/**
 * Categories of the bookings in the bank statement preview. The backend
 * recognizes, the user may override per row (keyed by `BankTransaction.index`).
 */
export type CategoryOverrides = ReadonlyMap<number, string>;

/**
 * Category a row starts with. "Ignorieren" is only a rule marker, never the
 * category of an expense, so a row ticked anyway falls back to "Sonstiges".
 */
export function startCategory(transaction: BankTransaction): string {
  if (transaction.category === RULE_CATEGORY_IGNORE) return FALLBACK_CATEGORY;
  return transaction.category ?? RULE_CATEGORY_FOOD;
}

/** Category a row is imported with: the user's choice or the start value. */
export function rowCategory(
  transaction: BankTransaction,
  overrides: CategoryOverrides,
): string {
  return overrides.get(transaction.index) ?? startCategory(transaction);
}

/**
 * Categories offered in the preview: those of the list, plus new ones just
 * entered in another row (they only reach the list with the import).
 */
export function importCategoryOptions(
  expenses: readonly Expense[],
  overrides: CategoryOverrides,
): string[] {
  return [...new Set([...categoryOptions(expenses), ...overrides.values()])];
}
