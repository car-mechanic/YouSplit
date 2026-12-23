import type { BankClassification, BankTransaction } from "./api";
import type { CategoryOverrides } from "./bankOverrides";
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
  const results = (
    await Promise.all([
      classify(expenseRows.map((t) => t.description), false),
      classify(incomeRows.map((t) => t.description), true),
    ])
  ).flat();
  const keep = new Set(currentOverrides().keys());
  const apply = (selected: ReadonlySet<number>) =>
    applyClassifications(transactions, rows, results, selected, keep);
  return {
    transactions: apply(new Set()).transactions,
    select: (selected) => apply(selected).selected,
  };
}
