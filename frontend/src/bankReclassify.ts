import type { BankClassification, BankTransaction } from "./api";
import type { CategoryOverrides } from "./bankOverrides";
import type { LatestGuard } from "./latestGuard";
import { applyClassifications } from "./merchantRules";

/** New classification of a preview, ready to be applied to the state. */
export interface Reclassification {
  transactions: BankTransaction[];
  /** Ticks after the change, based on the ticks at the time of applying. */
  select: (selected: ReadonlySet<number>) => Set<number>;
}

/**
 * Classify all bookings again. `currentOverrides` is read only after the
 * answer arrived: a category the user picks while the request runs must keep
 * its row ticked as well.
 */
export async function reclassify(
  transactions: BankTransaction[],
  classify: (
    descriptions: string[],
    income: boolean,
  ) => Promise<BankClassification[]>,
  currentOverrides: () => CategoryOverrides,
): Promise<Reclassification> {
  const expenseRows = transactions.filter((t) => t.amount < 0);
  const incomeRows = transactions.filter((t) => t.amount >= 0);
  const rows = [...expenseRows, ...incomeRows];
  const sharedRows = expenseRows.filter((t) => t.own_description !== null);
  const [ownResults, ...rowResults] = await Promise.all([
    classify(sharedRows.map((t) => t.own_description ?? ""), false),
    classify(expenseRows.map((t) => t.description), false),
    classify(incomeRows.map((t) => t.description), true),
  ]);
  const results = rowResults.flat();
  const ownFood = new Set(
    sharedRows.filter((_, i) => ownResults[i]?.is_food).map((t) => t.index),
  );
  const keep = new Set(currentOverrides().keys());
  const apply = (selected: ReadonlySet<number>) =>
    applyClassifications(transactions, rows, results, selected, keep, ownFood);
  return {
    transactions: apply(new Set()).transactions,
    select: (selected) => apply(selected).selected,
  };
}

/**
 * Classify the statement that is open now, not the one of the click that led
 * here: rows are keyed by position, so an answer applied to another statement
 * would tick the wrong bookings. `null` if no statement is open or `guard` was
 * renewed meanwhile (other statement or newer reclassification).
 */
export async function reclassifyOpen(
  openTransactions: () => BankTransaction[] | null,
  guard: LatestGuard,
  classify: Parameters<typeof reclassify>[1],
  currentOverrides: () => CategoryOverrides,
): Promise<Reclassification | null> {
  const transactions = openTransactions();
  if (!transactions) return null;
  const isLatest = guard.renew();
  const result = await reclassify(transactions, classify, currentOverrides);
  return isLatest() ? result : null;
}
