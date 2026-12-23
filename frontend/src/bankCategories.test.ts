import { describe, expect, it } from "vitest";
import {
  bookingTitle,
  canRememberMerchant,
  importCategoryOptions,
  incomeCategory,
  rememberCategory,
  rowCategory,
  startCategory,
} from "./bankCategories";
import { overrideByHand } from "./bankOverrides";
import type { CategoryOverrides } from "./bankOverrides";
import { categoryOptions, incomeCategoryOptions } from "./categories";
import { makeBankTransaction } from "./testBankTransaction";
import { makeExpense } from "./testExpense";

describe("startCategory", () => {
  it.each([
    ["Haushalt", "Haushalt"],
    ["Lebensmittel", "Lebensmittel"],
    [null, "Sonstiges"],
    ["Ignorieren", "Sonstiges"],
  ])("starts a row recognized as %j with %j", (category, expected) => {
    expect(startCategory(makeBankTransaction({ category }))).toBe(expected);
  });
});

describe("income", () => {
  it.each([
    [null, "Sonstige Einnahmen"],
    ["Ignorieren", "Sonstige Einnahmen"],
    ["Gehalt", "Gehalt"],
  ])("shows income with category %j as %j", (category, expected) => {
    const income = makeBankTransaction({ amount: 5, category });
    expect(incomeCategory(income)).toBe(expected);
  });

  it("offers salary once in addition to the categories of the list", () => {
    expect(incomeCategoryOptions(["Haushalt"])).toEqual(["Gehalt", "Haushalt"]);
    expect(incomeCategoryOptions(["Gehalt"])).toEqual(["Gehalt"]);
  });
});

describe("rowCategory", () => {
  it("prefers the choice of the user for exactly this row", () => {
    const overrides = overrideByHand(new Map(), 1, "Freizeit");
    const category = "Haushalt";
    expect(rowCategory(makeBankTransaction({ index: 1, category }), overrides)).toBe("Freizeit");
    expect(rowCategory(makeBankTransaction({ index: 2, category }), overrides)).toBe("Haushalt");
  });
});

describe("importCategoryOptions", () => {
  it("adds newly entered categories once after those of the list", () => {
    const expenses = [makeExpense({ category: "Urlaub" })];
    const overrides = ["Garten", "Garten", "Urlaub", "Haushalt"].reduce(
      (current, category, index) => overrideByHand(current, index, category),
      new Map() as CategoryOverrides,
    );
    expect(importCategoryOptions(expenses, overrides)).toEqual([
      ...categoryOptions(expenses),
      "Garten",
    ]);
  });
});

describe("remembering a merchant", () => {
  const none = new Map() as CategoryOverrides;
  const chosen = overrideByHand(none, 0, "Freizeit");
  const food = { category: "Lebensmittel", is_food: true };

  it.each([
    ["unknown, unticked", {}, false, none, true, "Sonstiges"],
    ["unknown, ticked", {}, true, none, true, "Sonstiges"],
    ["unknown, ticked with a category", {}, true, chosen, true, "Freizeit"],
    ["recognized, ticked", { category: "Haushalt" }, true, none, false, "Haushalt"],
    ["recognized, unticked", { category: "Haushalt" }, false, none, false, "Haushalt"],
    ["recognized, changed", { category: "Haushalt" }, true, chosen, true, "Freizeit"],
    ["food, ticked", food, true, none, false, "Lebensmittel"],
    ["food, unticked", food, false, none, true, "Ignorieren"],
    ["food, duplicate", { ...food, duplicate: true }, false, none, false, "Lebensmittel"],
    ["food, uncertain", { ...food, uncertain: true }, false, none, false, "Lebensmittel"],
    ["ignored, unticked", { category: "Ignorieren" }, false, none, false, "Ignorieren"],
    ["ignored, ticked", { category: "Ignorieren" }, true, none, true, "Sonstiges"],
  ])("%s", (_name, fields, checked, overrides, offered, category) => {
    const transaction = makeBankTransaction(fields);
    expect(canRememberMerchant(transaction, checked, overrides)).toBe(offered);
    expect(rememberCategory(transaction, checked, overrides)).toBe(category);
  });
});

describe("bookingTitle", () => {
  it.each([
    [{ label: "Rewe", description: "Lastschrift REWE" }, "Rewe"],
    [{ description: "Lastschrift Kino Musterstadt" }, "Kino Musterstadt"],
    [{ description: "x".repeat(80) }, "x".repeat(60)],
  ])("turns %j into a title", (fields, expected) => {
    expect(bookingTitle(makeBankTransaction(fields))).toBe(expected);
  });
});
