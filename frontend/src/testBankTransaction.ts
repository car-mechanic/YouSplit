import type { BankTransaction } from "./api";

/** Booking of a statement preview for tests; pass only the relevant fields. */
export function makeBankTransaction(
  overrides: Partial<BankTransaction>,
): BankTransaction {
  return {
    index: 0,
    booking_date: "2026-03-12",
    description: "",
    amount: -10,
    category: null,
    label: null,
    is_food: false,
    duplicate: false,
    sign_guessed: false,
    uncertain: false,
    own_description: null,
    ...overrides,
  };
}
