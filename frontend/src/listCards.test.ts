import { describe, expect, it } from "vitest";
import type { MyList } from "./api";
import { formatDate } from "./format";
import { fromBrowser, fromServer } from "./listCards";

const VISIT = "2026-12-01T10:00:00Z";

function myList(overrides: Partial<MyList> = {}): MyList {
  return {
    id: "l1",
    title: "WG",
    last_visit: VISIT,
    is_member: false,
    can_manage: true,
    ...overrides,
  };
}

describe("fromServer", () => {
  it("offers the actions only when the server allows them", () => {
    expect(fromServer(myList()).canManage).toBe(true);
    expect(
      fromServer(myList({ is_member: true, can_manage: false })).canManage,
    ).toBe(false);
  });

  it("describes lists that were never opened", () => {
    expect(fromServer(myList()).subtitle).toBe(formatDate(VISIT));
    expect(
      fromServer(myList({ last_visit: null, is_member: true })).subtitle,
    ).toBe("Mit dir geteilt");
    expect(fromServer(myList({ last_visit: null })).subtitle).toBe(
      "Von dir erstellt",
    );
  });
});

describe("fromBrowser", () => {
  it("keeps the actions without Home Assistant", () => {
    const card = fromBrowser({ id: "l1", title: "WG", lastVisit: VISIT });
    expect(card.canManage).toBe(true);
    expect(card.shared).toBe(false);
  });
});
