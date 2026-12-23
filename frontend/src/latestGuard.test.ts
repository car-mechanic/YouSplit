import { describe, expect, it } from "vitest";
import { createLatestGuard } from "./latestGuard";

describe("createLatestGuard", () => {
  it("outdates earlier contexts with every renewal", () => {
    const guard = createLatestGuard();
    const first = guard.capture();
    expect(first()).toBe(true);
    const second = guard.renew();
    expect(first()).toBe(false);
    expect(second()).toBe(true);
  });

  it("does not outdate anything by capturing", () => {
    const guard = createLatestGuard();
    const first = guard.renew();
    const second = guard.capture();
    expect(first()).toBe(true);
    expect(second()).toBe(true);
    guard.renew();
    expect(second()).toBe(false);
  });
});
