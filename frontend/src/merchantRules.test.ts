import { describe, expect, it } from "vitest";
import {
  applyClassifications,
  foldKeyword,
  isKeywordValid,
  keywordMatches,
  suggestKeyword,
  unmatchedRuleNotice,
} from "./merchantRules";
import { makeBankTransaction as row } from "./testBankTransaction";

describe("foldKeyword", () => {
  it("folds like the backend: case, umlauts, accents and punctuation", () => {
    expect(foldKeyword("Hans Meier e.K.")).toBe("HANS MEIER E K");
    expect(foldKeyword("Bäckerei Müller-Groß")).toBe("BAECKEREI MUELLER GROSS");
    expect(foldKeyword("Café  Crème")).toBe("CAFE CREME");
    expect(foldKeyword("  *** ")).toBe("");
  });
});

describe("isKeywordValid", () => {
  it("counts only letters and digits", () => {
    expect(isKeywordValid("Edk")).toBe(true);
    expect(isKeywordValid("ab")).toBe(false);
    expect(isKeywordValid("e.K.")).toBe(false);
    expect(isKeywordValid("  - ")).toBe(false);
  });
});

describe("suggestKeyword", () => {
  it("strips booking prefixes, numbers and the place after the legal form", () => {
    expect(
      suggestKeyword(
        "Kartenzahlung Hans Meier e.K. Musterstadt 12.03. Karte 1234",
        null,
      ),
    ).toBe("Hans Meier e.K.");
  });

  it("skips PayPal markers and stops at filler words", () => {
    expect(suggestKeyword("PayPal *Bauernhof Schulz sagt Danke", null)).toBe(
      "Bauernhof Schulz",
    );
  });

  it("skips leading dates and stops at a number", () => {
    expect(
      suggestKeyword("Basis-Lastschrift 12.03.2026 Hofladen Lindner 4711 Ref", null),
    ).toBe("Hofladen Lindner");
  });

  it("ends at a comma and after four words", () => {
    expect(suggestKeyword("Lastschrift Bio Markt Krause, Leipzig", null)).toBe(
      "Bio Markt Krause",
    );
    expect(suggestKeyword("Eins Zwei Drei Vier Fünf", null)).toBe(
      "Eins Zwei Drei Vier",
    );
  });

  it("prefers the recognized label if it occurs in the text", () => {
    expect(suggestKeyword("Kartenzahlung REWE Markt GmbH 1234", "Rewe")).toBe(
      "Rewe",
    );
    // A display name of a franchise operator is not in the text: take the text.
    expect(
      suggestKeyword("Lastschrift Yazici Einzelhandels OHG", "Rewe"),
    ).toBe("Yazici Einzelhandels OHG");
  });

  it("returns an empty suggestion when nothing usable is left", () => {
    expect(suggestKeyword("Kartenzahlung 12,34 EUR 4711", null)).toBe("");
  });
});

describe("applyClassifications", () => {
  it("updates rows and selection only where the food status changed", () => {
    const owner = row({ index: 0, description: "Hans Meier e.K." });
    const rewe = row({
      index: 1,
      description: "REWE",
      category: "Lebensmittel",
      label: "Rewe",
      is_food: true,
    });
    const dup = row({ index: 2, description: "Hans Meier e.K.", duplicate: true });
    const income = row({ index: 3, description: "Gehalt", amount: 2000 });
    const all = [owner, rewe, dup, income];
    const expenses = [owner, rewe, dup];

    const result = applyClassifications(
      all,
      expenses,
      [
        { category: "Lebensmittel", label: "Hans Meier E K", is_food: true },
        { category: "Ignorieren", label: "Rewe", is_food: false },
        { category: "Lebensmittel", label: "Hans Meier E K", is_food: true },
      ],
      new Set([1, 7]),
    );

    expect(result.transactions.map((t) => t.is_food)).toEqual([
      true,
      false,
      true,
      false,
    ]);
    expect(result.transactions[1].category).toBe("Ignorieren");
    expect(result.transactions[3]).toBe(income);
    // New food preselected, the duplicate not, the ignored row deselected,
    // unrelated selections kept.
    expect([...result.selected].sort()).toEqual([0, 7]);
  });

  it("does not preselect an uncertain row a new rule files as food", () => {
    const rows = [row({ index: 0 }), row({ index: 1, uncertain: true })];
    const food = { category: "Lebensmittel", label: "Rewe", is_food: true };
    const result = applyClassifications(rows, rows, [food, food], new Set());
    expect(result.selected).toEqual(new Set([0]));
    expect(result.transactions[1].is_food).toBe(true);
  });

  it("keeps rows ticked whose category the user set, unless they are ignored", () => {
    const food = { category: "Lebensmittel", is_food: true };
    const rows = [0, 1, 2].map((index) => row({ index, ...food }));
    const household = { category: "Haushalt", label: "Rewe", is_food: false };
    const result = applyClassifications(
      rows,
      rows,
      [household, household, { ...household, category: "Ignorieren" }],
      new Set([0, 1, 2]),
      new Set([1, 2]),
    );
    expect([...result.selected]).toEqual([1]);
  });

  it("does not select a merchant recognized with another category", () => {
    const rows = [row({ index: 0 }), row({ index: 1 })];
    const household = { category: "Haushalt", label: "Stadtwerke", is_food: false };
    const result = applyClassifications(
      rows,
      rows,
      [household, household],
      new Set([1]),
    );
    expect(result.transactions.map((t) => t.category)).toEqual(["Haushalt", "Haushalt"]);
    expect([...result.selected]).toEqual([1]);
  });
});

describe("keywordMatches", () => {
  it("compares whole words in the folded form", () => {
    expect(keywordMatches("müller e.k.", "Lastschrift MUELLER E K Ulm")).toBe(true);
    expect(keywordMatches("Mark", "SUPERMARKT Ulm")).toBe(false);
  });
});

describe("unmatchedRuleNotice", () => {
  it("is silent if the rule hits the booking", () => {
    expect(unmatchedRuleNotice("Kiosk", "Kiosk Ulm", true)).toBeNull();
  });

  it("says that the rule is saved but misses the booking", () => {
    const notice = unmatchedRuleNotice("Bäcker", "Kiosk Ulm", false);
    expect(notice).toContain("„Bäcker“ ist gespeichert");
    expect(notice).not.toContain("nur für diesen Import");
    expect(unmatchedRuleNotice("Bäcker", "Kiosk Ulm", true)).toContain(
      "nur für diesen Import",
    );
  });
});
