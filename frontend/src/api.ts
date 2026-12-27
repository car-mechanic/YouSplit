// Relativ zum <base href> (index.html): im HA-Ingress mit Präfix, sonst /api.
// Der Vite-Dev-Server leitet /api an das Backend weiter
// (siehe vite.config.ts). So funktioniert die App auch, wenn sie von einem
// anderen Rechner aus (z. B. ueber die IP des Servers) aufgerufen wird.
const API_BASE_URL = "api";

// Vom Backend (currency.py) unterstützte Währungen – speisen die Dropdowns.
// Aufgeteilt in Haupt- und "Mehr…"-Block (Roadmap 3.0 #2): das Dropdown zeigt
// zunächst die kuratierten Hauptwährungen und klappt die europäischen
// Nebenwährungen erst auf Wunsch auf. MUSS mit MAIN_/MORE_CURRENCIES im Backend
// übereinstimmen (sonst 422 bzw. kein Kurs). EUR ist Basis-/Default-Währung.
export const MAIN_CURRENCIES = ["EUR", "USD", "CHF", "GBP"] as const;
export const MORE_CURRENCIES = [
  "SEK",
  "NOK",
  "DKK",
  "PLN",
  "CZK",
  "HUF",
  "RON",
  "BGN",
  "ISK",
] as const;
export const CURRENCIES = [...MAIN_CURRENCIES, ...MORE_CURRENCIES] as const;

// ---------- Typen (spiegeln die Pydantic-Schemas des Backends) ----------

/**
 * Advanced Split (Roadmap 3.0 #3): explizite Pro-Person-Aufteilung als
 * {Name: Betrag} in der Erfassungswährung der Ausgabe. Die Summe entspricht
 * exakt `amount`. `null` = keine feine Aufteilung → Fallback auf `split_ratio`.
 */
export type Splits = Record<string, number>;

/** Person der Liste → Home-Assistant-Benutzer-ID. */
export type MemberUsers = Record<string, string>;

/** Personen einer Liste samt Verknüpfung mit HA-Benutzern (ein Bearbeitungsstand). */
export interface MembersValue {
  members: string[];
  memberUsers: MemberUsers;
}

export interface Expense {
  id: string;
  list_id: string;
  title: string;
  amount: number;
  payer_name: string;
  split_ratio: number;
  category: string;
  created_at: string; // ISO-8601, dient Sortierung + Duplikats-Prüfung
  receipt_date: string | null; // Ausgabedatum (ISO YYYY-MM-DD)
  // Multi-Currency: Erfassungswährung + Tageskurs (EUR je 1 Einheit currency).
  // EUR-Betrag = amount * exchange_rate.
  currency: string;
  exchange_rate: number;
  // Advanced Split: Pro-Person-Aufteilung {Name: Betrag} oder null (Fallback).
  splits: Splits | null;
}

export interface SharedList {
  id: string;
  title: string;
  created_at: string;
  /** Feste Personen der Liste (aus dem Tutorial); leer bei Altlisten. */
  members: string[];
  /** Person → Home-Assistant-Benutzer-ID (verknüpfte Personen). */
  member_users: MemberUsers;
  expenses: Expense[];
}

export interface ExpenseCreate {
  title: string;
  amount: number;
  payer_name: string;
  split_ratio: number;
  category?: string;
  // Ausgabedatum (ISO YYYY-MM-DD), Grundlage der Duplikats-Prüfung.
  receipt_date?: string | null;
  // Erfassungswährung; der Kurs wird serverseitig ermittelt (nicht mitschicken).
  currency?: string;
  // Advanced Split: Pro-Person-Aufteilung {Name: Betrag} (Summe = amount) oder null.
  splits?: Splits | null;
}

export interface ExpenseUpdate {
  title: string;
  amount: number;
  payer_name: string;
  split_ratio: number;
  category: string;
  // Ausgabendatum (ISO YYYY-MM-DD); im Bearbeiten-Formular ebenfalls anpassbar
  receipt_date?: string | null;
  currency?: string;
  // Advanced Split: Pro-Person-Aufteilung {Name: Betrag} (Summe = amount) oder null.
  splits?: Splits | null;
}

// ---------- Kassensturz / Settlement (N Personen) ----------

/** Eine einzelne Ausgleichszahlung: from_person zahlt an to_person. */
export interface SettlementTransaction {
  from_person: string;
  to_person: string;
  amount: number;
}

/** Saldo einer Person: net > 0 → bekommt Geld, net < 0 → schuldet Geld. */
export interface PersonBalance {
  name: string;
  paid: number;
  share: number;
  net: number;
}

export interface Settlement {
  balances: PersonBalance[];
  transactions: SettlementTransaction[];
}

/**
 * Fehlerantwort des Backends (HTTP-Status >= 400). Netzwerkfehler (Backend nicht
 * erreichbar) wirft `fetch` selbst als `TypeError` – daran lassen sich beide
 * Fälle unterscheiden.
 */
export class ApiError extends Error {
  readonly status: number;
  /** Ursache aus FastAPIs `{"detail": "..."}` – nutzerverständlich, deutsch. */
  readonly detail: string | null;

  constructor(status: number, detail: string | null) {
    super(detail ?? `API-Fehler ${status}`);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }
}

/** Das Backend meldet ein Duplikat (HTTP 409). */
export class DuplicateError extends ApiError {
  constructor(detail: string | null) {
    super(409, detail);
    this.name = "DuplicateError";
  }
}

/**
 * Hängt die vom Backend gemeldete Ursache an eine Fehlermeldung an, z. B.
 * "Ausgabe konnte nicht gespeichert werden: Wechselkurs für USD nicht abrufbar".
 * Ohne Ursache (Netzwerkfehler, 422 mit Feldliste) bleibt es bei `message`.
 */
export function withReason(message: string, error: unknown): string {
  return error instanceof ApiError && error.detail
    ? `${message}: ${error.detail}`
    : `${message}.`;
}

// ---------- Helpers ----------

async function handleResponse<T>(response: Response): Promise<T> {
  if (response.ok) {
    // 204 No Content (z. B. DELETE) hat keinen Body
    if (response.status === 204) return undefined as T;
    return response.json() as Promise<T>;
  }

  const body = await response.text();
  let detail: string | null = null;
  try {
    // FastAPI packt die Fehlerursache in {"detail": "..."}; bei 422 ist
    // detail eine Feldliste (kein String) und bleibt hier unberücksichtigt
    const parsed = JSON.parse(body) as { detail?: unknown };
    if (typeof parsed.detail === "string") detail = parsed.detail;
  } catch {
    // Body war kein JSON — dann reicht der Statuscode
  }

  if (response.status === 409) throw new DuplicateError(detail);
  // A proxy in front of the backend answers 413 with its own HTML page
  if (response.status === 413) detail ??= "Die Daten sind zu groß.";
  throw new ApiError(response.status, detail);
}

// ---------- API-Funktionen ----------

export async function createList(title: string): Promise<SharedList> {
  const response = await fetch(`${API_BASE_URL}/lists`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title }),
  });
  return handleResponse<SharedList>(response);
}

export async function getList(uuid: string): Promise<SharedList> {
  const response = await fetch(`${API_BASE_URL}/lists/${uuid}`);
  return handleResponse<SharedList>(response);
}

/** Rename a list (menu on the overview cards). */
export async function renameList(
  uuid: string,
  title: string,
): Promise<SharedList> {
  const response = await fetch(`${API_BASE_URL}/lists/${uuid}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title }),
  });
  return handleResponse<SharedList>(response);
}

/** Delete a list for everyone, including all its expenses. */
export async function deleteList(uuid: string): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/lists/${uuid}`, {
    method: "DELETE",
  });
  return handleResponse<void>(response);
}

/**
 * Personen der Liste samt Verknüpfung mit HA-Benutzern ersetzen (Namen werden
 * im Backend getrimmt/entdoppelt).
 */
export async function setMembers(
  uuid: string,
  value: MembersValue,
): Promise<SharedList> {
  const response = await fetch(`${API_BASE_URL}/lists/${uuid}/members`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      members: value.members,
      member_users: value.memberUsers,
    }),
  });
  return handleResponse<SharedList>(response);
}

/** Kassensturz für N Personen: wer schuldet wem wie viel (minimal). */
export async function getSettlement(uuid: string): Promise<Settlement> {
  const response = await fetch(`${API_BASE_URL}/lists/${uuid}/settlement`);
  return handleResponse<Settlement>(response);
}

export async function addExpense(
  uuid: string,
  expenseData: ExpenseCreate,
  force = false,
): Promise<Expense> {
  const query = force ? "?force=true" : "";
  const response = await fetch(`${API_BASE_URL}/lists/${uuid}/expenses${query}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(expenseData),
  });
  return handleResponse<Expense>(response);
}

export async function updateExpense(
  uuid: string,
  expenseId: string,
  expenseData: ExpenseUpdate,
): Promise<Expense> {
  const response = await fetch(
    `${API_BASE_URL}/lists/${uuid}/expenses/${expenseId}`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(expenseData),
    },
  );
  return handleResponse<Expense>(response);
}

export async function deleteExpense(
  uuid: string,
  expenseId: string,
): Promise<void> {
  const response = await fetch(
    `${API_BASE_URL}/lists/${uuid}/expenses/${expenseId}`,
    { method: "DELETE" },
  );
  await handleResponse<void>(response);
}

// ---------- Kontoauszug-Import (Epic 4.0 #3) ----------

/** Eine aus dem Kontoauszug gelesene Buchung (Spiegel von `BankTransaction`). */
export interface BankTransaction {
  index: number;
  booking_date: string | null; // ISO YYYY-MM-DD
  description: string;
  /** Negativ bei Ausgaben, positiv bei Einnahmen. */
  amount: number;
  category: string | null;
  /** Anzeigename des Treffers (z. B. "Rewe") – Vorschlag für den Titel. */
  label: string | null;
  is_food: boolean;
  /** Gleicher Betrag am selben Tag existiert in der Liste bereits. */
  duplicate: boolean;
  /** Vorzeichen war im PDF nicht erkennbar (wurde angenommen). */
  sign_guessed: boolean;
  /**
   * May be a balance or purpose line instead of a booking of its own, or is
   * food only because of text that may belong to the next booking.
   */
  uncertain: boolean;
  /** `description` without that shared text; `null` if nothing is shared. */
  own_description: string | null;
}

export interface BankStatementPreview {
  transactions: BankTransaction[];
  warnings: string[];
}

export interface BankImportItem {
  title: string;
  /** Positiver Betrag in EUR. */
  amount: number;
  booking_date: string | null;
  /** Falls back to `BankImportRequest.category`. */
  category?: string;
}

export interface BankImportRequest {
  payer_name: string;
  category?: string; // Default im Backend: "Lebensmittel"
  items: BankImportItem[];
}

export interface BankImportResult {
  created: number;
  total: number;
}

/** Mirror of `MAX_STATEMENT_BYTES` in the backend. */
const MAX_STATEMENT_BYTES = 15 * 1024 * 1024;

/**
 * Uploads a bank statement (PDF) and returns the recognized bookings as preview.
 * Nothing is stored, only `importBankStatement` creates expenses.
 *
 * Throws the 413 for an oversized file without sending it: that saves the upload,
 * and a connection cut halfway would only surface as a network error.
 */
export async function parseBankStatement(
  uuid: string,
  file: File,
): Promise<BankStatementPreview> {
  if (file.size > MAX_STATEMENT_BYTES) {
    throw new ApiError(413, "Das PDF ist zu groß (max. 15 MB).");
  }

  const formData = new FormData();
  formData.append("statement", file);

  const response = await fetch(`${API_BASE_URL}/lists/${uuid}/bank-statement/parse`, {
    method: "POST",
    body: formData,
  });
  return handleResponse<BankStatementPreview>(response);
}

/** Result of `classify` for one booking text (mirror of `BankClassification`). */
export interface BankClassification {
  category: string | null;
  label: string | null;
  is_food: boolean;
}

export interface BankClassifyResponse {
  results: BankClassification[];
}

/** Texts per request; mirrors `MAX_CLASSIFY_TEXTS` in `schemas.py`. */
const CLASSIFY_BATCH_SIZE = 500;
/** Longest text per entry; mirrors `MAX_CLASSIFY_TEXT_LENGTH` in `schemas.py`. */
const CLASSIFY_TEXT_LENGTH = 500;

/**
 * Classify preview texts again with the list's current rules (after a merchant
 * was remembered or forgotten). The PDF is not stored, so the texts go back.
 * Results come in the order of `descriptions`. Income only follows the user's
 * rules, so it needs its own call.
 *
 * The parser has no fixed booking limit, so long statements are sent in
 * blocks instead of guessing a maximum the backend would have to accept.
 * Merchant names sit at the start of a booking text; cutting it off does not
 * change the result in practice.
 */
export async function classifyBankBookings(
  uuid: string,
  descriptions: string[],
  income: boolean,
): Promise<BankClassification[]> {
  const results: BankClassification[] = [];
  for (let start = 0; start < descriptions.length; start += CLASSIFY_BATCH_SIZE) {
    const batch = descriptions
      .slice(start, start + CLASSIFY_BATCH_SIZE)
      .map((text) => text.slice(0, CLASSIFY_TEXT_LENGTH));
    const response = await fetch(
      `${API_BASE_URL}/lists/${uuid}/bank-statement/classify`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ descriptions: batch, income }),
      },
    );
    results.push(...(await handleResponse<BankClassifyResponse>(response)).results);
  }
  return results;
}

/** Die in der Vorschau bestätigten Buchungen als einzelne Ausgaben anlegen. */
export async function importBankStatement(
  uuid: string,
  payload: BankImportRequest,
): Promise<BankImportResult> {
  const response = await fetch(
    `${API_BASE_URL}/lists/${uuid}/bank-statement/import`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
  return handleResponse<BankImportResult>(response);
}

// ---------- Remembered merchants (category rules of the import) ----------

/** A remembered merchant (mirror of `CategoryRuleResponse`). */
export interface CategoryRule {
  id: string;
  list_id: string;
  recipient_keyword: string;
  /** Any category of the list or `RULE_CATEGORY_IGNORE` (categories.ts). */
  category: string;
}

/** Request body (mirror of `CategoryRuleCreate`). */
export interface CategoryRuleCreate {
  recipient_keyword: string;
  category: string;
}

export async function getCategoryRules(uuid: string): Promise<CategoryRule[]> {
  const response = await fetch(`${API_BASE_URL}/lists/${uuid}/category-rules`);
  return handleResponse<CategoryRule[]>(response);
}

/**
 * Remember a merchant. The same keyword (ignoring case, umlauts, punctuation)
 * updates the existing rule instead of adding a second one.
 */
export async function saveCategoryRule(
  uuid: string,
  rule: CategoryRuleCreate,
): Promise<CategoryRule> {
  const response = await fetch(`${API_BASE_URL}/lists/${uuid}/category-rules`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(rule),
  });
  return handleResponse<CategoryRule>(response);
}

export async function deleteCategoryRule(
  uuid: string,
  ruleId: string,
): Promise<void> {
  const response = await fetch(
    `${API_BASE_URL}/lists/${uuid}/category-rules/${ruleId}`,
    { method: "DELETE" },
  );
  await handleResponse<void>(response);
}

// ---------- Home-Assistant-Benutzer (nur über Ingress) ----------

/** Der über Home Assistant angemeldete Benutzer (Spiegel von `CurrentUser`). */
export interface CurrentUser {
  id: string;
  name: string;
  display_name: string;
}

/** Auswählbarer HA-Benutzer für die Personen einer Liste. */
export interface HaUserOption {
  id: string;
  name: string;
}

/** Eine Liste unter „Meine Listen“ (Spiegel von `MyList`). */
export interface MyList {
  id: string;
  title: string;
  /** Last own visit; null = linked or created, but never opened. */
  last_visit: string | null;
  /** Linked as a person of the list (then it cannot be removed). */
  is_member: boolean;
  /** May rename and delete the list (its creator, or anyone if it has none). */
  can_manage: boolean;
}

/** Angemeldeter HA-Benutzer oder null (direkter Port, Entwicklung). */
export async function getMe(): Promise<CurrentUser | null> {
  const response = await fetch(`${API_BASE_URL}/me`);
  return handleResponse<CurrentUser | null>(response);
}

export async function getMyLists(): Promise<MyList[]> {
  const response = await fetch(`${API_BASE_URL}/me/lists`);
  return handleResponse<MyList[]>(response);
}

/** Liste als besucht merken: erscheint dann auf allen Geräten. */
export async function recordVisit(listId: string): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/me/lists/${listId}`, {
    method: "PUT",
  });
  await handleResponse<void>(response);
}

/** Liste aus „Meine Listen“ nehmen (die Liste selbst bleibt bestehen). */
export async function forgetList(listId: string): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/me/lists/${listId}`, {
    method: "DELETE",
  });
  await handleResponse<void>(response);
}

/** Lokal gemerkte Listen dieses Geräts in „Meine Listen“ übernehmen. */
export async function importLists(listIds: string[]): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/me/lists/import`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ list_ids: listIds }),
  });
  await handleResponse<void>(response);
}

export async function getHaUsers(): Promise<HaUserOption[]> {
  const response = await fetch(`${API_BASE_URL}/ha/users`);
  return handleResponse<HaUserOption[]>(response);
}
