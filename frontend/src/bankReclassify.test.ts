import { describe, expect, it } from "vitest";
import type { BankClassification } from "./api";
import { overrideByHand } from "./bankOverrides";
import type { CategoryOverrides } from "./bankOverrides";
import { reclassify, reclassifyOpen } from "./bankReclassify";
import { createLatestGuard } from "./latestGuard";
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

describe("reclassify with text shared between two bookings", () => {
  const shared = {
    index: 0,
    amount: -80,
    description: "Stadtwerke Hans Meier",
    own_description: "Stadtwerke",
  };
  const food = { category: "Lebensmittel", label: null, is_food: true };
  /** Backend whose only food rule is `keyword`. */
  const foodRule = (keyword: string) => async (descriptions: string[]) =>
    descriptions.map((text) => (text.includes(keyword) ? food : notFood));
  const run = async (
    row: Parameters<typeof makeBankTransaction>[0],
    keyword: string,
    ticked: number[] = [],
    overrides: CategoryOverrides = new Map(),
  ) => {
    const { transactions, select } = await reclassify(
      [makeBankTransaction({ ...shared, ...row })],
      foodRule(keyword),
      () => overrides,
    );
    const { is_food, uncertain } = transactions[0];
    return { is_food, uncertain, selected: [...select(new Set(ticked))] };
  };

  it("does not preselect food found only in the shared text", async () => {
    expect(await run({}, "Hans Meier")).toEqual({
      is_food: true,
      uncertain: true,
      selected: [],
    });
  });

  it("preselects food found in the own text, also if it was uncertain", async () => {
    const certain = { is_food: true, uncertain: false, selected: [0] };
    expect(await run({}, "Stadtwerke")).toEqual(certain);
    const before = { ...food, uncertain: true };
    expect(await run(before, "Stadtwerke")).toEqual(certain);
  });

  it("unticks a row that loses its own hit, unless the user set its category", async () => {
    expect((await run(food, "Hans Meier", [0])).selected).toEqual([]);
    const byHand = overrideByHand(new Map(), 0, "Freizeit");
    expect((await run(food, "Hans Meier", [0], byHand)).selected).toEqual([0]);
  });

  it("keeps the tick the user set on an uncertain row", async () => {
    const before = { ...food, uncertain: true };
    expect((await run(before, "Hans Meier", [0])).selected).toEqual([0]);
  });

  it("clears the mark when the shared hit is gone", async () => {
    const before = { ...food, uncertain: true };
    expect((await run(before, "nothing")).uncertain).toBe(false);
  });

  it("keeps a row uncertain that the parser marked", async () => {
    const row = { own_description: null, uncertain: true };
    expect((await run(row, "Stadtwerke")).uncertain).toBe(true);
  });
});

describe("reclassifyOpen", () => {
  const statement = (description: string) => [
    makeBankTransaction({ index: 0, description }),
  ];
  const echo = async (descriptions: string[]) =>
    descriptions.map((category) => ({ ...notFood, category }));
  const noOverrides = () => new Map();

  it("drops the answer if another statement was opened meanwhile", async () => {
    const guard = createLatestGuard();
    const pending = reclassifyOpen(() => statement("old"), guard, echo, noOverrides);
    guard.renew();
    expect(await pending).toBeNull();
  });

  it("classifies the statement open at the call, only the latest call wins", async () => {
    const guard = createLatestGuard();
    let open = statement("old");
    const older = reclassifyOpen(() => open, guard, echo, noOverrides);
    open = statement("new");
    const newer = reclassifyOpen(() => open, guard, echo, noOverrides);
    expect(await older).toBeNull();
    expect((await newer)?.transactions[0].category).toBe("new");
  });

  it("does nothing without an open statement", async () => {
    const guard = createLatestGuard();
    const running = guard.capture();
    expect(await reclassifyOpen(() => null, guard, echo, noOverrides)).toBeNull();
    expect(running()).toBe(true);
  });
});
