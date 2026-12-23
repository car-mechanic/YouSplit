import { describe, expect, it } from "vitest";
import { overrideByHand, overrideByRule, withoutRule } from "./bankOverrides";
import type { CategoryOverrides } from "./bankOverrides";

const none: CategoryOverrides = new Map();
const rule = { id: "r1", category: "Haushalt" };

describe("overrides of a remembered merchant", () => {
  it("disappear with the rule, other overrides stay", () => {
    let overrides = overrideByHand(none, 1, "Freizeit");
    overrides = overrideByRule(overrides, 2, rule);
    overrides = overrideByRule(overrides, 3, { id: "r2", category: "Drogerie" });
    expect(overrides.get(2)?.category).toBe("Haushalt");
    expect([...withoutRule(overrides, "r1").keys()]).toEqual([1, 3]);
  });

  it("stay after deleting the rule if the category was picked by hand", () => {
    const before = overrideByRule(overrideByHand(none, 1, "Haushalt"), 1, rule);
    const after = overrideByHand(overrideByRule(none, 1, rule), 1, "Freizeit");
    expect(withoutRule(before, "r1").get(1)?.category).toBe("Haushalt");
    expect(withoutRule(after, "r1").get(1)?.category).toBe("Freizeit");
  });

  it("follow the rule when it is saved with another category", () => {
    const overrides = overrideByRule(none, 1, rule);
    const changed = overrideByRule(overrides, 2, { id: "r1", category: "Freizeit" });
    expect([...changed.values()].map((o) => o.category)).toEqual([
      "Freizeit",
      "Freizeit",
    ]);
  });

  it("are never set to the ignore marker", () => {
    const ignore = { id: "r1", category: "Ignorieren" };
    expect(overrideByRule(overrideByRule(none, 1, rule), 1, ignore).size).toBe(0);
  });

  it("are not set for income", () => {
    expect(overrideByRule(none, null, rule).size).toBe(0);
  });
});
