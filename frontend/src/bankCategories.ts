import type { BankTransaction, Expense } from "./api";
import type { CategoryOverrides } from "./bankOverrides";
import {
  categoryOptions,
  FALLBACK_CATEGORY,
  OTHER_INCOME,
  RULE_CATEGORY_IGNORE,
} from "./categories";

// Categories of the bookings in the bank statement preview. The backend
// recognizes, the user may override per row.

/**
 * Category a row starts with. Unrecognized bookings start with "Sonstiges",
 * never as food: ticked rent must not be imported as groceries. "Ignorieren" is
 * only a rule marker, never the category of an expense, so it falls back too.
 */
export function startCategory(transaction: BankTransaction): string {
  const { category } = transaction;
  return category === null || category === RULE_CATEGORY_IGNORE
    ? FALLBACK_CATEGORY
    : category;
}

/** Category a row is imported with: the user's choice or the start value. */
export function rowCategory(
  transaction: BankTransaction,
  overrides: CategoryOverrides,
): string {
  return overrides.get(transaction.index)?.category ?? startCategory(transaction);
}

/** Category shown for income: only a rule of the user names one. */
export function incomeCategory(transaction: BankTransaction): string {
  const { category } = transaction;
  return category === null || category === RULE_CATEGORY_IGNORE
    ? OTHER_INCOME
    : category;
}

/**
 * Categories offered in the preview: those of the list, plus new ones just
 * entered in another row (they only reach the list with the import).
 */
export function importCategoryOptions(
  expenses: readonly Expense[],
  overrides: CategoryOverrides,
): string[] {
  const chosen = [...overrides.values()].map((override) => override.category);
  return [...new Set([...categoryOptions(expenses), ...chosen])];
}

/**
 * Rows the app never ticks by itself: importing them may count an expense
 * twice, so they need a click on the row.
 */
export function needsDeliberateTick(transaction: BankTransaction): boolean {
  return transaction.duplicate || transaction.uncertain;
}

/**
 * What the user decided about a row, or `null` if nothing is known yet.
 * Unticking recognized food means "not food"; a row the app itself left
 * unticked says nothing.
 */
function decidedCategory(
  transaction: BankTransaction,
  checked: boolean,
  overrides: CategoryOverrides,
): string | null {
  if (checked) return rowCategory(transaction, overrides);
  if (transaction.is_food && !needsDeliberateTick(transaction)) {
    return RULE_CATEGORY_IGNORE;
  }
  return transaction.category;
}

/** Remembering helps if the recognition found nothing or the user disagrees. */
export function canRememberMerchant(
  transaction: BankTransaction,
  checked: boolean,
  overrides: CategoryOverrides,
): boolean {
  return (
    transaction.category === null ||
    decidedCategory(transaction, checked, overrides) !== transaction.category
  );
}

/** Category the "Händler merken" form of a row starts with. */
export function rememberCategory(
  transaction: BankTransaction,
  checked: boolean,
  overrides: CategoryOverrides,
): string {
  return (
    decidedCategory(transaction, checked, overrides) ??
    rowCategory(transaction, overrides)
  );
}

// Booking types say nothing as a title, so they are cut off at the start.
const BOOKING_TYPE_PREFIX =
  /^(basis-?lastschrift|lastschrift|kartenzahlung|girocard|debitkarte|visa|mastercard|überweisung|ueberweisung|dauerauftrag|sepa)\s+/i;

/** Expense title of a booking: recognized merchant or shortened text. */
export function bookingTitle(transaction: BankTransaction): string {
  if (transaction.label) return transaction.label;
  const cleaned = transaction.description.replace(BOOKING_TYPE_PREFIX, "");
  return (cleaned || transaction.description).slice(0, 60);
}

/** DOM id of a whole row (the view focuses it after a rule moved it). */
export function bankRowId(index: number): string {
  return `bank-row-${index}`;
}

/** DOM id of a row's category dropdown (the view refocuses it after a move). */
export function bankCategoryId(index: number): string {
  return `bank-category-${index}`;
}
