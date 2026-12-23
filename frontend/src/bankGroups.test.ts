import { describe, expect, it } from "vitest";
import {
  canSelectAll,
  groupExpenses,
  groupOfRow,
  INCOME_GROUP,
  isAllSelected,
  preselected,
  selectAll,
  sumCents,
  summarize,
} from "./bankGroups";
import { overrideByHand } from "./bankOverrides";
import type { CategoryOverrides } from "./bankOverrides";
import {
  DEFAULT_CATEGORIES,
  FALLBACK_CATEGORY,
  RULE_CATEGORY_IGNORE,
  UNCATEGORIZED,
} from "./categories";
import { applyClassifications } from "./merchantRules";
import { makeBankTransaction } from "./testBankTransaction";

const none = new Map() as CategoryOverrides;
const row = makeBankTransaction;

function shape(...args: Parameters<typeof groupExpenses>) {
  return groupExpenses(...args).map((g) => [
    g.category,
    g.rows.map((r) => r.index),
  ]);
}

describe("groupExpenses", () => {
  it("puts food first, uncategorized last and leaves out income", () => {
    const rows = [
      row({ index: 0 }),
      row({ index: 1, category: "Zoo" }),
      row({ index: 2, category: "Freizeit" }),
      row({ index: 3, category: "Angeln" }),
      row({ index: 4, category: "Haushalt" }),
      row({ index: 5, category: "Lebensmittel", is_food: true }),
      row({ index: 6, category: "Ignorieren" }),
      row({ index: 7, amount: 50 }),
    ];
    expect(shape(rows, none, DEFAULT_CATEGORIES)).toEqual([
      ["Lebensmittel", [5]],
      ["Haushalt", [4]],
      ["Freizeit", [2]],
      ["Sonstiges", [6]],
      ["Angeln", [3]],
      ["Zoo", [1]],
      [UNCATEGORIZED, [0]],
    ]);
  });

  it("keeps an empty food group", () => {
    expect(groupExpenses([], none, DEFAULT_CATEGORIES)).toEqual([
      { category: "Lebensmittel", rows: [], total: 0 },
    ]);
  });

  it("sums exactly to the cent", () => {
    const rows = [0.1, 0.2, 1.15].map((amount, index) =>
      row({ index, amount: -amount, category: "Haushalt" }),
    );
    expect(groupExpenses(rows, none, DEFAULT_CATEGORIES)[1].total).toBe(1.45);
    expect(sumCents(Array<number>(10).fill(0.1))).toBe(1);
  });

  it("moves only the row whose category the user changed", () => {
    const rows = [row({ index: 0 }), row({ index: 1 }), row({ index: 2 })];
    const overrides = overrideByHand(overrideByHand(none, 1, "Haushalt"), 2, "Lebensmittel");
    expect(shape(rows, overrides, DEFAULT_CATEGORIES)).toEqual([
      ["Lebensmittel", [2]],
      ["Haushalt", [1]],
      [UNCATEGORIZED, [0]],
    ]);
  });

  it("moves rows of a remembered merchant, other rows keep tick and category", () => {
    const rows = [row({ index: 0 }), row({ index: 1 }), row({ index: 2 })];
    const overrides = overrideByHand(none, 1, "Freizeit");
    const result = { category: "Haushalt", label: "Shop", is_food: false };
    const unknown = { category: null, label: null, is_food: false };
    const next = applyClassifications(
      rows,
      rows,
      [result, result, unknown],
      new Set([1, 2]),
      new Set(overrides.keys()),
    );
    expect(shape(next.transactions, overrides, DEFAULT_CATEGORIES)).toEqual([
      ["Lebensmittel", []],
      ["Haushalt", [0]],
      ["Freizeit", [1]],
      [UNCATEGORIZED, [2]],
    ]);
    expect(next.selected).toEqual(new Set([1, 2]));
  });
});

describe("summarize", () => {
  it("adds up income, expenses and the difference to the cent", () => {
    const rows = [0.1, 0.2, -0.7, -1.15].map((amount) => row({ amount }));
    expect(summarize(rows)).toEqual({
      income: 0.3,
      expenses: 1.85,
      balance: -1.55,
      signGuessed: false,
    });
  });

  it("reports guessed signs", () => {
    const rows = [row({}), row({ sign_guessed: true })];
    expect(summarize(rows).signGuessed).toBe(true);
  });
});

describe("selecting a whole group", () => {
  const rows = [row({ index: 1 }), row({ index: 2, duplicate: true })];

  it("skips duplicates and keeps ticks of other groups", () => {
    const selected = selectAll(rows, new Set([9]), true);
    expect(selected).toEqual(new Set([9, 1]));
    expect(isAllSelected(rows, selected)).toBe(true);
  });

  it("keeps a duplicate the user ticked", () => {
    expect(selectAll(rows, new Set([2]), true)).toEqual(new Set([1, 2]));
  });

  it("unticks everything in the group, duplicates included", () => {
    expect(selectAll(rows, new Set([1, 2, 9]), false)).toEqual(new Set([9]));
  });

  it("offers nothing for a group of duplicates", () => {
    expect(canSelectAll([rows[1]])).toBe(false);
    expect(isAllSelected([rows[1]], new Set([2]))).toBe(false);
  });
});

describe("rows that need a deliberate tick", () => {
  const food = { category: "Lebensmittel", is_food: true };
  const rows = [
    row({ index: 0, ...food }),
    row({ index: 1, ...food, uncertain: true }),
    row({ index: 2, ...food, duplicate: true }),
    row({ index: 3, category: "Haushalt" }),
    row({ index: 4, ...food, amount: 5 }),
  ];

  it("preselects only certain new food expenses", () => {
    expect(preselected(rows)).toEqual(new Set([0]));
  });

  it("leaves an uncertain row out of select all, unticking clears it", () => {
    expect(selectAll(rows.slice(0, 2), new Set(), true)).toEqual(new Set([0]));
    expect(selectAll(rows.slice(0, 2), new Set([0, 1]), false)).toEqual(
      new Set(),
    );
    expect(canSelectAll([rows[1]])).toBe(false);
  });
});

describe("groupOfRow", () => {
  const rows = [
    row({ index: 3, category: RULE_CATEGORY_IGNORE }),
    row({ index: 4 }),
    row({ index: 5, amount: 20 }),
  ];

  it("finds the group a rule moved the row to", () => {
    expect(groupOfRow(rows, 3, none)).toBe(FALLBACK_CATEGORY);
    expect(groupOfRow(rows, 4, none)).toBe(UNCATEGORIZED);
    expect(groupOfRow(rows, 4, overrideByHand(none, 4, "Freizeit"))).toBe(
      "Freizeit",
    );
    expect(groupOfRow(rows, 5, none)).toBe(INCOME_GROUP);
  });

  it("knows no group for a missing row", () => {
    expect(groupOfRow(rows, 9, none)).toBeNull();
  });

  it("names a group that is really shown", () => {
    const shown = groupExpenses(rows, none, []).find((g) =>
      g.rows.some((r) => r.index === 3),
    );
    expect(shown?.category).toBe(groupOfRow(rows, 3, none));
  });
});
