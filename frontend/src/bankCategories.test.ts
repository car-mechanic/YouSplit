import { describe, expect, it } from "vitest";
import {
  importCategoryOptions,
  rowCategory,
  startCategory,
} from "./bankCategories";
import { categoryOptions } from "./categories";
import { makeBankTransaction } from "./testBankTransaction";
import { makeExpense } from "./testExpense";

describe("startCategory", () => {
  it.each([
    ["Haushalt", "Haushalt"],
    ["Lebensmittel", "Lebensmittel"],
    [null, "Lebensmittel"],
    ["Ignorieren", "Sonstiges"],
  ])("starts a row recognized as %j with %j", (category, expected) => {
    expect(startCategory(makeBankTransaction({ category }))).toBe(expected);
  });
});

describe("rowCategory", () => {
  it("prefers the choice of the user for exactly this row", () => {
    const overrides = new Map([[1, "Freizeit"]]);
    const category = "Haushalt";
    expect(rowCategory(makeBankTransaction({ index: 1, category }), overrides)).toBe("Freizeit");
    expect(rowCategory(makeBankTransaction({ index: 2, category }), overrides)).toBe("Haushalt");
  });
});

describe("importCategoryOptions", () => {
  it("adds newly entered categories once after those of the list", () => {
    const expenses = [makeExpense({ category: "Urlaub" })];
    const overrides = new Map([
      [1, "Garten"],
      [2, "Garten"],
      [3, "Urlaub"],
      [4, "Haushalt"],
    ]);
    expect(importCategoryOptions(expenses, overrides)).toEqual([
      ...categoryOptions(expenses),
      "Garten",
    ]);
  });
});
