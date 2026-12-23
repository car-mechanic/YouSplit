import type { BankTransaction } from "./api";
import { needsDeliberateTick, rowCategory } from "./bankCategories";
import type { CategoryOverrides } from "./bankOverrides";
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

/** Totals of the whole statement, independent of what is ticked. */
export interface BankSummary {
  income: number;
  expenses: number;
  /** Income minus expenses. */
  balance: number;
  /** At least one sign was not readable in the PDF, so the totals may be off. */
  signGuessed: boolean;
}

export function summarize(
  transactions: readonly BankTransaction[],
): BankSummary {
  const amounts = transactions.map((t) => t.amount);
  return {
    income: sumCents(amounts.filter((amount) => amount >= 0)),
    expenses: sumCents(amounts.filter((a) => a < 0).map(Math.abs)),
    balance: sumCents(amounts),
    signGuessed: transactions.some((t) => t.sign_guessed),
  };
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

/** Key of the income group; the NUL keeps it apart from any typed category. */
export const INCOME_GROUP = "\0income";

/** Group in which the row `index` is shown, `null` if there is no such row. */
export function groupOfRow(
  transactions: readonly BankTransaction[],
  index: number,
  overrides: CategoryOverrides,
): string | null {
  const row = transactions.find((t) => t.index === index);
  if (!row) return null;
  return row.amount >= 0 ? INCOME_GROUP : groupCategory(row, overrides);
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

/** Rows ticked right after reading a statement: certain, new food expenses. */
export function preselected(
  transactions: readonly BankTransaction[],
): Set<number> {
  return new Set(
    bulkRows(transactions)
      .filter((row) => row.amount < 0 && row.is_food)
      .map((row) => row.index),
  );
}

/** Rows "select all" ticks. */
function bulkRows(rows: readonly BankTransaction[]): BankTransaction[] {
  return rows.filter((row) => !needsDeliberateTick(row));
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
 * Tick or untick a whole group. Ticking skips duplicates and uncertain rows,
 * unticking clears them too: "none" must not leave a booking behind that gets imported.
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
