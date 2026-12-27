export const formatEuro = (value: number): string =>
  new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" }).format(
    value,
  );

/**
 * Formatiert einen Betrag in seiner Erfassungswährung (Multi-Currency).
 * EUR wird mit dem €-Symbol gezeigt ("24,50 €"), Fremdwährungen mit ihrem
 * ISO-Code ("50,00 USD") — so ist auf einen Blick klar, dass es NICHT Euro ist.
 */
export const formatMoney = (value: number, currency: string): string =>
  new Intl.NumberFormat("de-DE", {
    style: "currency",
    currency,
    currencyDisplay: currency === "EUR" ? "symbol" : "code",
  }).format(value);

// "1.234", "1.234.567,89": groups of exactly three digits, no leading zero
const GROUPED_BY_DOT = /^[1-9]\d{0,2}(\.\d{3})+(,\d*)?$/;
// "1,234.56", "1,234,567": a lone comma ("1,234") does not count as grouping
const GROUPED_BY_COMMA = /^[1-9]\d{0,2}((,\d{3})+\.\d*|(,\d{3}){2,})$/;
const PLAIN_NUMBER = /^(\d+[.,]?\d*|[.,]\d+)$/;

/**
 * Reads a typed amount. German notation wins where a text is ambiguous:
 *
 * - "1.234" is 1234: a lone dot before exactly three digits groups thousands.
 *   "12.50" and "0.234" cannot be grouped, there the dot is the decimal sign.
 * - "1,234" is 1.234: a lone comma is always the decimal sign. The edit form
 *   relies on this, it prefills stored amounts with a decimal comma.
 * - With both signs the last one is the decimal sign ("1.234,56", "1,234.56").
 *
 * Returns NaN for anything else, also for broken grouping ("1.23,45"): asking
 * again is better than storing a guessed amount.
 */
export function parseAmount(input: string): number {
  const text = input.replace(/[\s€]/g, "");
  if (GROUPED_BY_DOT.test(text)) {
    return Number(text.replaceAll(".", "").replace(",", "."));
  }
  if (GROUPED_BY_COMMA.test(text)) return Number(text.replaceAll(",", ""));
  return PLAIN_NUMBER.test(text) ? Number(text.replace(",", ".")) : Number.NaN;
}

/**
 * Reads a typed percentage. Unlike amounts it never needs thousands, so a lone
 * dot is always the decimal sign: "33.333" is a third, not 33333.
 */
export const parsePercent = (input: string): number =>
  parseAmount(input.replace(/^([^.,]*)\.([^.,]*)$/, "$1,$2"));

/**
 * Formatiert ein ISO-Datum (nur der Datumsanteil "YYYY-MM-DD" wird genutzt,
 * auch aus einem vollen Zeitstempel) als deutsches Datum "TT.MM.JJJJ".
 * Die Komponenten werden LOKAL interpretiert (`new Date(y, m-1, d)`), damit
 * Zeitzonen den Kalendertag nicht um einen Tag verschieben.
 */
export const formatDate = (iso: string): string => {
  const [year, month, day] = iso.slice(0, 10).split("-").map(Number);
  if (!year || !month || !day) return "";
  return new Intl.DateTimeFormat("de-DE", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date(year, month - 1, day));
};
