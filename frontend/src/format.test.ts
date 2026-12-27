import { describe, expect, it } from "vitest";
import { formatDate, formatMoney, parseAmount, parsePercent } from "./format";

describe("parseAmount", () => {
  it.each([
    ["24,50", 24.5],
    ["24.50", 24.5],
    ["24", 24],
    [" 12 € ", 12],
    ["1.234,56", 1234.56],
    ["1,234.56", 1234.56],
    ["1.234.567", 1234567],
    ["1.234.567,89", 1234567.89],
    [",5", 0.5],
    ["5,", 5],
    ["0", 0],
    // A lone dot before exactly three digits groups thousands
    ["1.234", 1234],
    ["12.345", 12345],
    ["123.456 €", 123456],
    // ... but not where no thousands group can stand
    ["0.234", 0.234],
    ["1234.567", 1234.567],
    ["12.50", 12.5],
    ["12.5", 12.5],
    ["1.2345", 1.2345],
    // A lone comma is always the decimal sign
    ["12,5", 12.5],
    ["1,234", 1.234],
    ["1234,5", 1234.5],
    ["1,234,567", 1234567],
    ["1,234,567.89", 1234567.89],
    // Intermediate states while typing
    ["1.", 1],
    ["1.234,", 1234],
  ])("liest %j als %d", (input, expected) => {
    expect(parseAmount(input)).toBeCloseTo(expected, 10);
  });

  it.each(["", "   ", "abc", "12abc", "1,2,3", "-5", ".", ",", "1e5", "1.2.3", "1.234.56", "1.23,45", "1234.567,89", "0.123.456"])(
    "lehnt %j ab",
    (input) => {
      expect(parseAmount(input)).toBeNaN();
    },
  );

  it("liest 1.234,56 nicht mehr als 1,234 (früher parseFloat)", () => {
    expect(parseAmount("1.234,56")).not.toBeCloseTo(1.234, 3);
  });

  // The edit form prefills the stored amount with a decimal comma
  it.each([1234, 1234.5, 12.5, 1.234, 0.99, 1234567.89])(
    "reads the prefilled amount %d back unchanged",
    (stored) => {
      expect(parseAmount(stored.toString().replace(".", ","))).toBe(stored);
    },
  );
});

describe("parsePercent", () => {
  it.each([
    ["33.333", 33.333],
    ["33,333", 33.333],
    ["12.5 ", 12.5],
    ["50", 50],
    ["", Number.NaN],
    ["abc", Number.NaN],
  ])("reads %j as %d, a lone dot is always the decimal sign", (input, expected) => {
    expect(parsePercent(input)).toBe(expected);
  });
});

describe("formatMoney", () => {
  it("zeigt EUR mit Symbol und Fremdwährungen mit ISO-Code", () => {
    // Intl trennt Zahl und Währung mit einem geschützten Leerzeichen
    expect(formatMoney(24.5, "EUR").replace(/\s/g, " ")).toBe("24,50 €");
    expect(formatMoney(50, "USD").replace(/\s/g, " ")).toBe("50,00 USD");
  });
});

describe("formatDate", () => {
  it("nimmt den Kalendertag ohne Zeitzonen-Verschiebung", () => {
    expect(formatDate("2026-08-12")).toBe("12.08.2026");
    expect(formatDate("2026-08-12T23:30:00+00:00")).toBe("12.08.2026");
  });

  it("gibt bei unlesbarem Wert einen leeren Text zurück", () => {
    expect(formatDate("")).toBe("");
  });
});
