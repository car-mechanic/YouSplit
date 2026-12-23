import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  Landmark,
  Loader2,
  X,
} from "lucide-react";
import {
  classifyBankBookings,
  deleteCategoryRule,
  getCategoryRules,
  importBankStatement,
  parseBankStatement,
  saveCategoryRule,
  withReason,
} from "../api";
import type {
  BankStatementPreview,
  BankTransaction,
  CategoryRule,
  Expense,
} from "../api";
import {
  bankCategoryId,
  bankRowId,
  bookingTitle,
  canRememberMerchant,
  importCategoryOptions,
  incomeCategory,
  rememberCategory,
  rowCategory,
} from "../bankCategories";
import {
  canSelectAll,
  groupExpenses,
  groupOfRow,
  INCOME_GROUP,
  isAllSelected,
  selectAll,
  sumCents,
  summarize,
} from "../bankGroups";
import type { BankGroup } from "../bankGroups";
import { overrideByHand, overrideByRule, withoutRule } from "../bankOverrides";
import type { CategoryOverrides } from "../bankOverrides";
import { reclassifyOpen } from "../bankReclassify";
import {
  categoryLabel,
  FALLBACK_CATEGORY,
  RULE_CATEGORY_FOOD,
  SALARY_CATEGORY,
  UNCATEGORIZED,
} from "../categories";
import { createLatestGuard } from "../latestGuard";
import {
  isKeywordValid,
  suggestKeyword,
  unmatchedRuleNotice,
} from "../merchantRules";
import { formatEuro } from "../format";
import { collectParticipants } from "../participants";
import { initialPayer, payerStorageKey } from "../payerStorage";
import BankBookingGroup from "./BankBookingGroup";
import BankBookingRow from "./BankBookingRow";
import BankRowCategory from "./BankRowCategory";
import BankSummaryCard from "./BankSummaryCard";
import RememberedMerchants from "./RememberedMerchants";
import RememberMerchantForm from "./RememberMerchantForm";
import type { RememberDraft } from "./RememberMerchantForm";
import StatementDropzone from "./StatementDropzone";

// Sentinel-Wert des Dropdowns für "Neue Person hinzufügen …"
const NEW_PAYER = "__new__";

const INITIAL_OPEN_GROUPS: ReadonlySet<string> = new Set([RULE_CATEGORY_FOOD]);

const inputClass =
  "w-full rounded-xl border border-gray-300 px-4 py-3 outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/30";

/** MIME type or extension: mobile browsers do not set the type reliably. */
function isPdf(file: File): boolean {
  return (
    file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")
  );
}

interface BankStatementViewProps {
  listId: string;
  /** Bestehende Ausgaben – daraus ergeben sich die bekannten Personen. */
  expenses: Expense[];
  /** Feste Personen der Liste. */
  members: string[];
  /** Mit dem HA-Benutzer verknüpfte Person: Zahler-Vorschlag ohne Gerätenamen. */
  linkedPayer: string | null;
  /** Nach erfolgreichem Import: ListView lädt die Liste neu. */
  onImported: () => void;
}

type Stage = "idle" | "parsing" | "preview" | "importing" | "done";

/**
 * Bank statement import: upload a PDF, check the bookings grouped by category,
 * then create an expense for every ticked one (split fairly, backend:
 * `bank-statement/import`).
 *
 * The recognition is generic (no bank specific layout), so there is always a
 * preview: hits can be unticked and missed bookings ticked by hand.
 */
function BankStatementView({
  listId,
  expenses,
  members,
  linkedPayer,
  onImported,
}: BankStatementViewProps) {
  const [stage, setStage] = useState<Stage>("idle");
  const [fileName, setFileName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<BankStatementPreview | null>(null);
  // Same value for code that continues after a request, where the state of the
  // render is outdated. Only written by `updatePreview`.
  const latestPreview = useRef(preview);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  // Categories set by hand or by remembering a merchant from the row; all
  // other rows follow the recognition.
  const [categoryOverrides, setCategoryOverrides] = useState<CategoryOverrides>(
    new Map(),
  );
  // Like `latestPreview`, only written by `updateOverrides`.
  const latestOverrides = useRef(categoryOverrides);
  // Renewed by every reclassification, new file and reset, so a slow answer
  // never lands on another statement or overwrites a newer one.
  const [refreshGuard] = useState(createLatestGuard);
  // Renewed by reset, the only way to another statement.
  const [statementGuard] = useState(createLatestGuard);
  // Renewed by every changed rule.
  const [rulesGuard] = useState(createLatestGuard);
  const [openGroups, setOpenGroups] =
    useState<ReadonlySet<string>>(INITIAL_OPEN_GROUPS);
  // Row to focus after the next render; a new object focuses it again.
  const [focusRow, setFocusRow] = useState<{ index: number } | null>(null);
  const [result, setResult] = useState<{
    created: number;
    total: number;
  } | null>(null);

  // Remembered merchants of the list (server side, shared by all devices).
  const [rules, setRules] = useState<CategoryRule[]>([]);
  const [rulesError, setRulesError] = useState<string | null>(null);
  const [remember, setRemember] = useState<RememberDraft | null>(null);
  // Shown at the row until its rule is deleted or another form opens.
  const [ruleNotice, setRuleNotice] = useState<{
    index: number;
    ruleId: string;
    text: string;
  } | null>(null);
  const [rememberBusy, setRememberBusy] = useState(false);
  const [rememberError, setRememberError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getCategoryRules(listId)
      .then((loaded) => {
        if (!cancelled) setRules(loaded);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setRulesError(
            withReason("Gemerkte Händler konnten nicht geladen werden", err),
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [listId]);

  useEffect(() => {
    if (focusRow) document.getElementById(bankRowId(focusRow.index))?.focus();
  }, [focusRow]);

  // Bekannte Personen der Liste (Zahler und Mit-Esser, wie im Kassensturz)
  const knownPersons = useMemo(
    () => collectParticipants(expenses, members),
    [expenses, members],
  );

  const [payerName, setPayerName] = useState<string>(() =>
    initialPayer(listId, linkedPayer),
  );
  // Freitext nur, wenn es noch niemanden zur Auswahl gibt; sonst Dropdown mit
  // Platzhalter "Bitte wählen …" (kein stilles Raten, wer bezahlt hat).
  const [addingNewPayer, setAddingNewPayer] = useState<boolean>(
    () => !initialPayer(listId, linkedPayer) && knownPersons.length === 0,
  );

  // Dropdown-Optionen: Bekannte plus ein evtl. gemerkter Gerätename.
  const payerOptions = useMemo(() => {
    const options = [...knownPersons];
    const current = payerName.trim();
    if (current && !addingNewPayer && !options.includes(current)) {
      options.push(current);
    }
    return options;
  }, [knownPersons, payerName, addingNewPayer]);

  const categories = useMemo(
    () => importCategoryOptions(expenses, categoryOverrides),
    [expenses, categoryOverrides],
  );
  // Only expenses (negative) can be imported; income is just shown.
  const groups = useMemo(
    () =>
      groupExpenses(preview?.transactions ?? [], categoryOverrides, categories),
    [preview, categoryOverrides, categories],
  );
  const summary = useMemo(
    () => summarize(preview?.transactions ?? []),
    [preview],
  );
  const incomeRows = (preview?.transactions ?? []).filter((t) => t.amount >= 0);
  const selectedRows = useMemo(
    () => groups.flatMap((g) => g.rows).filter((t) => selected.has(t.index)),
    [groups, selected],
  );
  const selectedTotal = sumCents(selectedRows.map((t) => Math.abs(t.amount)));

  async function handleFile(file: File) {
    if (!isPdf(file)) {
      setError("Bitte eine PDF-Datei auswählen (.pdf).");
      return;
    }
    setError(null);
    setFileName(file.name);
    setStage("parsing");
    refreshGuard.renew();
    const rulesUnchanged = rulesGuard.capture();
    try {
      const parsed = await parseBankStatement(listId, file);
      updatePreview(parsed);
      updateOverrides(() => new Map());
      // Vorauswahl: erkannte Lebensmittel, aber nichts, was es schon gibt.
      setSelected(
        new Set(
          parsed.transactions
            .filter((t) => t.amount < 0 && t.is_food && !t.duplicate)
            .map((t) => t.index),
        ),
      );
      setOpenGroups(INITIAL_OPEN_GROUPS);
      setStage("preview");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Der Kontoauszug konnte nicht gelesen werden.",
      );
      setStage("idle");
      return;
    }
    // A rule changed while the file was read, which may have used the old ones.
    if (!rulesUnchanged()) {
      try {
        await refreshPreview();
      } catch (err) {
        setRulesError(withReason("Die Vorschau ist nicht aktuell", err));
      }
    }
  }

  function reset() {
    refreshGuard.renew();
    statementGuard.renew();
    setRemember(null);
    setRememberBusy(false);
    setRememberError(null);
    setRuleNotice(null);
    setStage("idle");
    updatePreview(null);
    setSelected(new Set());
    updateOverrides(() => new Map());
    setFileName(null);
    setError(null);
    setResult(null);
  }

  function toggle(index: number) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }

  function updatePreview(next: BankStatementPreview | null) {
    latestPreview.current = next;
    setPreview(next);
  }

  function updateOverrides(
    update: (current: CategoryOverrides) => CategoryOverrides,
  ) {
    latestOverrides.current = update(latestOverrides.current);
    setCategoryOverrides(latestOverrides.current);
  }

  function showGroup(category: string) {
    setOpenGroups((current) => new Set(current).add(category));
  }

  /** Open the group the row is in now, after a rule may have moved it. */
  function showGroupOfRow(index: number) {
    const group = groupOfRow(
      latestPreview.current?.transactions ?? [],
      index,
      latestOverrides.current,
    );
    if (group !== null) showGroup(group);
  }

  function toggleGroup(category: string) {
    setOpenGroups((current) => {
      const next = new Set(current);
      if (!next.delete(category)) next.add(category);
      return next;
    });
  }

  /**
   * The row jumps to the group of its new category. Open that group and focus
   * the dropdown there again, otherwise the row (and the keyboard focus) would
   * vanish into a collapsed group.
   */
  function moveRow(index: number, category: string) {
    updateOverrides((current) => overrideByHand(current, index, category));
    showGroup(category);
    requestAnimationFrame(() =>
      document.getElementById(bankCategoryId(index))?.focus(),
    );
  }

  // ---------- Remembered merchants ----------

  /** The default category is what the user just decided for this row. */
  function openRemember(transaction: BankTransaction) {
    // The running save closes its form and focuses its row at the end.
    if (rememberBusy) return;
    setRuleNotice(null);
    setRememberError(null);
    setRemember({
      index: transaction.index,
      keyword: suggestKeyword(transaction.description, transaction.label),
      category:
        transaction.amount >= 0
          ? SALARY_CATEGORY
          : rememberCategory(
              transaction,
              selected.has(transaction.index),
              categoryOverrides,
            ),
    });
  }

  /**
   * Classify the open preview again in the backend, so every row with the
   * same merchant follows the changed rules at once. The backend owns the
   * matching (folding, rule precedence, longest keyword); a local copy would
   * drift apart from it.
   *
   * Ticks the user sets while the request runs stay, and so do rows with an
   * override.
   */
  async function refreshPreview(): Promise<void> {
    const result = await reclassifyOpen(
      () => latestPreview.current?.transactions ?? null,
      refreshGuard,
      (descriptions, income) =>
        classifyBankBookings(listId, descriptions, income),
      () => latestOverrides.current,
    );
    if (!result || !latestPreview.current) return;
    updatePreview({
      ...latestPreview.current,
      transactions: result.transactions,
    });
    setSelected(result.select);
  }

  async function handleRememberSave() {
    if (!remember || !isKeywordValid(remember.keyword)) return;
    const isSameStatement = statementGuard.capture();
    setRememberBusy(true);
    setRememberError(null);
    let saved: CategoryRule;
    try {
      saved = await saveCategoryRule(listId, {
        recipient_keyword: remember.keyword.trim(),
        category: remember.category,
      });
    } catch (err) {
      if (!isSameStatement()) {
        setRulesError(withReason("Händler konnte nicht gemerkt werden", err));
        return;
      }
      setRememberError(withReason("Händler konnte nicht gemerkt werden", err));
      setRememberBusy(false);
      return;
    }
    rulesGuard.renew();
    setRules((current) =>
      [...current.filter((rule) => rule.id !== saved.id), saved].sort((a, b) =>
        a.recipient_keyword.localeCompare(b.recipient_keyword, "de"),
      ),
    );
    // The row belongs to a closed statement; the one open now only follows the
    // new rule.
    if (!isSameStatement()) {
      try {
        await refreshPreview();
      } catch (err) {
        setRulesError(
          withReason("Händler gemerkt, aber die Vorschau ist nicht aktuell", err),
        );
      }
      return;
    }
    const isIncome = incomeRows.some((t) => t.index === remember.index);
    // Income is not imported and only follows the rules, so no choice per row.
    updateOverrides((current) =>
      overrideByRule(current, isIncome ? null : remember.index, saved),
    );
    const row = preview?.transactions.find((t) => t.index === remember.index);
    const text =
      row &&
      unmatchedRuleNotice(
        saved.recipient_keyword,
        row.description,
        latestOverrides.current.has(row.index),
      );
    setRuleNotice(text ? { index: row.index, ruleId: saved.id, text } : null);
    // The override may move the row before the answer does; the form in it has
    // to stay visible, also for an error.
    showGroupOfRow(remember.index);
    try {
      await refreshPreview();
      if (!isSameStatement()) return;
      showGroupOfRow(remember.index);
      setRemember(null);
      setFocusRow({ index: remember.index });
    } catch (err) {
      if (!isSameStatement()) return;
      setRememberError(
        withReason("Händler gemerkt, aber die Vorschau ist nicht aktuell", err),
      );
    } finally {
      if (isSameStatement()) setRememberBusy(false);
    }
  }

  async function handleRuleDelete(rule: CategoryRule) {
    setRulesError(null);
    try {
      await deleteCategoryRule(listId, rule.id);
    } catch (err) {
      setRulesError(withReason("Händler konnte nicht entfernt werden", err));
      return;
    }
    rulesGuard.renew();
    setRules((current) => current.filter((r) => r.id !== rule.id));
    updateOverrides((current) => withoutRule(current, rule.id));
    setRuleNotice((current) => (current?.ruleId === rule.id ? null : current));
    try {
      await refreshPreview();
    } catch (err) {
      setRulesError(
        withReason("Händler entfernt, aber die Vorschau ist nicht aktuell", err),
      );
    }
  }

  function handlePayerSelect(value: string) {
    if (value === NEW_PAYER) {
      setAddingNewPayer(true);
      setPayerName("");
      return;
    }
    setAddingNewPayer(false);
    setPayerName(value);
  }

  async function handleImport() {
    const payer = payerName.trim();
    if (!payer) {
      setError("Bitte angeben, wer bezahlt hat.");
      return;
    }
    if (selectedRows.length === 0) return;

    setError(null);
    setStage("importing");
    try {
      const response = await importBankStatement(listId, {
        payer_name: payer,
        items: selectedRows.map((t) => ({
          title: bookingTitle(t),
          amount: Math.abs(t.amount),
          booking_date: t.booking_date,
          category: rowCategory(t, categoryOverrides),
        })),
      });
      localStorage.setItem(payerStorageKey(listId), payer);
      setPayerName(payer);
      setAddingNewPayer(false);
      setResult(response);
      setStage("done");
      onImported();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Der Import ist fehlgeschlagen.",
      );
      setStage("preview");
    }
  }

  // ---------- Bookings of the preview ----------

  function noticeOf({ index }: BankTransaction) {
    return ruleNotice?.index === index ? ruleNotice.text : undefined;
  }

  function renderRow(transaction: BankTransaction) {
    const checked = selected.has(transaction.index);
    const canRemember =
      stage === "preview" &&
      canRememberMerchant(transaction, checked, categoryOverrides);
    const draft = remember?.index === transaction.index ? remember : null;
    const title = bookingTitle(transaction);
    return (
      <BankBookingRow
        key={transaction.index}
        transaction={transaction}
        title={title}
        checked={checked}
        onToggle={() => toggle(transaction.index)}
        onRemember={
          canRemember && !draft ? () => openRemember(transaction) : undefined
        }
        category={
          checked && (
            <BankRowCategory
              index={transaction.index}
              title={title}
              value={rowCategory(transaction, categoryOverrides)}
              options={categories}
              onChange={(category) => moveRow(transaction.index, category)}
            />
          )
        }
        rememberForm={draft && renderRememberForm(draft, false)}
        notice={noticeOf(transaction)}
      />
    );
  }

  function renderRememberForm(draft: RememberDraft, income: boolean) {
    return (
      <RememberMerchantForm
        draft={draft}
        categories={categories}
        income={income}
        busy={rememberBusy}
        error={rememberError}
        onChange={setRemember}
        onSave={() => void handleRememberSave()}
        onCancel={() => {
          setRemember(null);
          setRememberError(null);
        }}
      />
    );
  }

  function renderGroup({ category, rows, total }: BankGroup) {
    return (
      <BankBookingGroup
        key={category}
        title={categoryLabel(category)}
        count={rows.length}
        total={total}
        selectedCount={rows.filter((t) => selected.has(t.index)).length}
        open={openGroups.has(category)}
        onToggleOpen={() => toggleGroup(category)}
        allSelected={isAllSelected(rows, selected)}
        onSelectAll={
          canSelectAll(rows)
            ? (checked) =>
                setSelected((current) => selectAll(rows, current, checked))
            : undefined
        }
      >
        {rows.length === 0 && (
          <li className="rounded-xl bg-gray-50 px-4 py-4 text-sm text-gray-500">
            Keine Lebensmitteleinkäufe erkannt. In den anderen Gruppen kannst du
            Buchungen von Hand auswählen.
          </li>
        )}
        {category === UNCATEGORIZED && (
          <li className="text-xs text-gray-500">
            Angehakte Buchungen starten mit der Kategorie „{FALLBACK_CATEGORY}“.
            Prüfe sie vor dem Import.
          </li>
        )}
        {rows.map(renderRow)}
      </BankBookingGroup>
    );
  }

  function renderIncome() {
    return (
      <BankBookingGroup
        title="Einnahmen"
        count={incomeRows.length}
        total={summary.income}
        open={openGroups.has(INCOME_GROUP)}
        onToggleOpen={() => toggleGroup(INCOME_GROUP)}
      >
        <li className="text-xs text-gray-500">
          Einnahmen werden nur angezeigt und nicht importiert.
        </li>
        {incomeRows.map((transaction) => {
          const draft =
            remember?.index === transaction.index ? remember : null;
          const canRemember =
            stage === "preview" && transaction.category === null && !draft;
          return (
            <BankBookingRow
              key={transaction.index}
              transaction={transaction}
              title={bookingTitle(transaction)}
              onRemember={
                canRemember ? () => openRemember(transaction) : undefined
              }
              category={
                <p className="ml-3 mt-1 text-xs text-gray-500">
                  Kategorie: {categoryLabel(incomeCategory(transaction))}
                </p>
              }
              rememberForm={draft && renderRememberForm(draft, true)}
              notice={noticeOf(transaction)}
            />
          );
        })}
      </BankBookingGroup>
    );
  }

  const merchantRules = (
    <RememberedMerchants
      rules={rules}
      error={rulesError}
      disabled={stage === "importing"}
      onDelete={(rule) => void handleRuleDelete(rule)}
    />
  );

  return (
    <div className="mt-6 rounded-xl border border-gray-100 bg-white p-5 shadow-sm sm:p-6">
      <h2 className="mb-1 flex items-center gap-2 text-lg font-semibold text-gray-900">
        <Landmark className="h-5 w-5 text-emerald-600" />
        Kontoauszug importieren
      </h2>

      {/* ---------- 1) Upload ---------- */}
      {(stage === "idle" || stage === "parsing") && (
        <>
          <p className="mb-4 text-sm text-gray-500">
            Lade einen Kontoauszug als PDF hoch. YouSplit sucht darin deine
            Lebensmitteleinkäufe (REWE, EDEKA, ALDI, LIDL …) und zeigt sie dir
            vorab zur Kontrolle. Das PDF wird nicht gespeichert.
          </p>

          {stage === "parsing" ? (
            <div className="flex flex-col items-center gap-3 rounded-xl border border-gray-200 bg-gray-50 px-4 py-10 text-center">
              <Loader2 className="h-6 w-6 animate-spin text-emerald-600" />
              <span className="text-sm font-medium text-gray-700">
                Kontoauszug wird gelesen …
              </span>
              {fileName && (
                <span className="max-w-full truncate text-xs text-gray-400">
                  {fileName}
                </span>
              )}
            </div>
          ) : (
            <StatementDropzone onFile={(file) => void handleFile(file)} />
          )}

          {merchantRules}
        </>
      )}

      {/* ---------- 2) Vorschau ---------- */}
      {(stage === "preview" || stage === "importing") && preview && (
        <>
          <div className="mb-4 flex items-center gap-2 rounded-xl bg-gray-50 px-4 py-3 text-sm text-gray-700">
            <FileText className="h-5 w-5 shrink-0 text-gray-400" />
            <span className="truncate">{fileName}</span>
            <button
              type="button"
              onClick={reset}
              disabled={stage === "importing"}
              aria-label="Anderen Auszug wählen"
              className="ml-auto shrink-0 rounded-lg p-1 text-gray-400 transition hover:bg-gray-200 hover:text-gray-600 disabled:opacity-50"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {preview.warnings.length > 0 && (
            <div className="mb-4 flex gap-2 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <ul className="space-y-1">
                {preview.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            </div>
          )}

          <BankSummaryCard summary={summary} />
          <p className="text-xs text-gray-500">
            Hake an, was in die Liste soll, und prüfe die Kategorie jeder
            Buchung.
          </p>
          {groups.map(renderGroup)}

          {incomeRows.length > 0 && renderIncome()}

          {merchantRules}

          {/* Zahler: die Ausgaben werden fair auf alle Personen der Liste geteilt */}
          <div className="mt-5">
            <label
              htmlFor="bank-payer"
              className="mb-1 block text-sm font-medium text-gray-700"
            >
              Wer hat bezahlt?
            </label>
            {payerOptions.length > 0 && !addingNewPayer ? (
              <select
                id="bank-payer"
                value={payerName}
                onChange={(event) => handlePayerSelect(event.target.value)}
                className={`${inputClass} bg-white`}
              >
                {!payerName.trim() && (
                  <option value="" disabled>
                    Bitte wählen …
                  </option>
                )}
                {payerOptions.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
                <option value={NEW_PAYER}>Neue Person hinzufügen …</option>
              </select>
            ) : (
              <input
                id="bank-payer"
                type="text"
                value={payerName}
                onChange={(event) => setPayerName(event.target.value)}
                placeholder="z. B. Max"
                maxLength={100}
                className={inputClass}
              />
            )}
            <p className="mt-1 text-xs text-gray-400">
              Jede Buchung wird zu gleichen Teilen auf alle Personen der Liste
              aufgeteilt.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void handleImport()}
            disabled={
              stage === "importing" ||
              selectedRows.length === 0 ||
              !payerName.trim()
            }
            className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-3 font-semibold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-gray-300"
          >
            {stage === "importing" && (
              <Loader2 className="h-4 w-4 animate-spin" />
            )}
            {selectedRows.length === 0
              ? "Keine Buchung ausgewählt"
              : `${selectedRows.length} Buchung${selectedRows.length === 1 ? "" : "en"} anlegen (${formatEuro(selectedTotal)})`}
          </button>
        </>
      )}

      {/* ---------- 3) Fertig ---------- */}
      {stage === "done" && result && (
        <div className="mt-4 text-center">
          <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" />
          <p className="mt-3 text-base font-semibold text-gray-900">
            {result.created} Ausgabe{result.created === 1 ? "" : "n"} angelegt
          </p>
          <p className="mt-1 text-sm text-gray-500">
            Gesamt {formatEuro(result.total)} – du findest sie im Tab „Ausgaben“
            und im Kassensturz.
          </p>
          <button
            type="button"
            onClick={reset}
            className="mt-5 rounded-xl border border-gray-300 px-4 py-2.5 text-sm font-semibold text-gray-700 transition hover:bg-gray-50"
          >
            Weiteren Auszug importieren
          </button>
        </div>
      )}

      {error && (
        <p className="mt-3 text-center text-sm text-red-600">{error}</p>
      )}
    </div>
  );
}

export default BankStatementView;
