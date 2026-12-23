import { describe, expect, it } from "vitest";
import type { BankClassification } from "./api";
import { overrideByHand } from "./bankOverrides";
import type { CategoryOverrides } from "./bankOverrides";
import { reclassify } from "./bankReclassify";
import { makeBankTransaction } from "./testBankTransaction";

const notFood: BankClassification = { category: null, label: null, is_food: false };

describe("reclassify", () => {
  it("keeps a row ticked whose category is picked while the request runs", async () => {
    const food = { amount: -5, category: "Lebensmittel", is_food: true };
    const transactions = [0, 1].map((index) =>
      makeBankTransaction({ index, ...food }),
    );
    let overrides: CategoryOverrides = new Map();
    let answer = () => {};
    const waiting = new Promise<void>((resolve) => {
      answer = resolve;
    });

    const pending = reclassify(
      transactions,
      async (descriptions) => {
        await waiting;
        return descriptions.map(() => notFood);
      },
      () => overrides,
    );
    overrides = overrideByHand(overrides, 1, "Freizeit");
    answer();

    const { select } = await pending;
    expect([...select(new Set([0, 1]))]).toEqual([1]);
  });

  it("assigns the answers to expenses and income in statement order", async () => {
    const transactions = [
      makeBankTransaction({ index: 0, amount: 5, description: "in" }),
      makeBankTransaction({ index: 1, amount: -5, description: "out" }),
    ];
    const result = await reclassify(
      transactions,
      async (descriptions, income) =>
        descriptions.map((d) => ({ ...notFood, category: `${d} ${income}` })),
      () => new Map(),
    );
    expect(result.transactions.map((t) => t.category)).toEqual([
      "in true",
      "out false",
    ]);
  });
});
