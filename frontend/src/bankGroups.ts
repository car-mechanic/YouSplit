import type { BankTransaction } from "./api";
import { rowCategory } from "./bankCategories";
import type { CategoryOverrides } from "./bankCategories";
import { RULE_CATEGORY_FOOD, UNCATEGORIZED } from "./categories";

/** Expenses of the bank statement preview that share a category. */
export interface BankGroup {
  /** Category, also the key; `UNCATEGORIZED` collects unrecognized bookings. */
  category: string;
  rows: BankTransaction[];
  /** Sum of the absolute amounts, exact to the cent. */
  total: number;
}

/** Sum in whole cents, so floating point errors do not add up. */
export function sumCents(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + Math.round(value * 100), 0) / 100;
}

/**
 * Group a row is shown in: the category it is imported with, except that
 * bookings nobody categorized yet stay visible as such.
 */
export function groupCategory(
  transaction: BankTransaction,
  overrides: CategoryOverrides,
): string {
  if (transaction.category === null && !overrides.has(transaction.index)) {
    return UNCATEGORIZED;
  }
  return rowCategory(transaction, overrides);
}

/**
 * Expenses by category: food first (always present, even if empty), then the
 * categories in the order of `categories`, then others (known only from a
 * remembered merchant) alphabetically, uncategorized bookings last.
 */
export function groupExpenses(
  transactions: readonly BankTransaction[],
  overrides: CategoryOverrides,
  categories: readonly string[],
): BankGroup[] {
  const rowsByCategory = new Map<string, BankTransaction[]>([
    [RULE_CATEGORY_FOOD, []],
  ]);
  for (const transaction of transactions) {
    if (transaction.amount >= 0) continue;
    const category = groupCategory(transaction, overrides);
    const rows = rowsByCategory.get(category);
    if (rows) rows.push(transaction);
    else rowsByCategory.set(category, [transaction]);
  }

  function rank(category: string): number {
    if (category === RULE_CATEGORY_FOOD) return -1;
    if (category === UNCATEGORIZED) return categories.length + 1;
    const position = categories.indexOf(category);
    return position >= 0 ? position : categories.length;
  }
  return [...rowsByCategory]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b, "de"))
    .map(([category, rows]) => ({
      category,
      rows,
      total: sumCents(rows.map((row) => Math.abs(row.amount))),
    }));
}

/** Rows "select all" ticks: a duplicate always needs a deliberate click. */
function bulkRows(rows: readonly BankTransaction[]): BankTransaction[] {
  return rows.filter((row) => !row.duplicate);
}

/** Whether "select all" has anything to offer in this group. */
export function canSelectAll(rows: readonly BankTransaction[]): boolean {
  return bulkRows(rows).length > 0;
}

export function isAllSelected(
  rows: readonly BankTransaction[],
  selected: ReadonlySet<number>,
): boolean {
  return (
    canSelectAll(rows) && bulkRows(rows).every((row) => selected.has(row.index))
  );
}

/**
 * Tick or untick a whole group. Ticking skips duplicates, unticking clears
 * them too: "none" must not leave a booking behind that gets imported.
 */
export function selectAll(
  rows: readonly BankTransaction[],
  selected: ReadonlySet<number>,
  checked: boolean,
): Set<number> {
  const next = new Set(selected);
  if (checked) for (const row of bulkRows(rows)) next.add(row.index);
  else for (const row of rows) next.delete(row.index);
  return next;
}
