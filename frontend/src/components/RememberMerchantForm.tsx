import { Loader2 } from "lucide-react";
import {
  incomeCategoryOptions,
  ruleCategoryLabel,
  ruleCategoryOptions,
} from "../categories";
import {
  isKeywordValid,
  MIN_KEYWORD_LENGTH,
  RULES_VISIBILITY_HINT,
} from "../merchantRules";

const fieldClass =
  "w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/30";

/** Open "Händler merken" form of one preview row. */
export interface RememberDraft {
  index: number;
  keyword: string;
  category: string;
}

interface RememberMerchantFormProps {
  draft: RememberDraft;
  /** Categories of the list; "Keine Lebensmittel" is added here. */
  categories: string[];
  /** Income offers "Gehalt" instead of the "not food" marker. */
  income: boolean;
  busy: boolean;
  error: string | null;
  onChange: (draft: RememberDraft) => void;
  onSave: () => void;
  onCancel: () => void;
}

/** Form to remember the merchant of a booking with a category. */
function RememberMerchantForm({
  draft,
  categories,
  income,
  busy,
  error,
  onChange,
  onSave,
  onCancel,
}: RememberMerchantFormProps) {
  const valid = isKeywordValid(draft.keyword);
  const options = income
    ? incomeCategoryOptions(categories)
    : ruleCategoryOptions(categories, draft.category);
  return (
    <div className="mt-2 rounded-xl border border-emerald-100 bg-emerald-50/40 px-3 py-3 sm:ml-7">
      <label
        htmlFor={`remember-keyword-${draft.index}`}
        className="mb-1 block text-xs font-medium text-gray-700"
      >
        Stichwort (Händler oder Empfänger)
      </label>
      <input
        id={`remember-keyword-${draft.index}`}
        type="text"
        value={draft.keyword}
        onChange={(event) => onChange({ ...draft, keyword: event.target.value })}
        maxLength={200}
        placeholder="z. B. Hans Meier e.K."
        className={fieldClass}
      />
      <label
        htmlFor={`remember-category-${draft.index}`}
        className="mb-1 mt-2 block text-xs font-medium text-gray-700"
      >
        Buchungen mit diesem Stichwort sind
      </label>
      <select
        id={`remember-category-${draft.index}`}
        value={draft.category}
        onChange={(event) => onChange({ ...draft, category: event.target.value })}
        className={fieldClass}
      >
        {options.map((category) => (
          <option key={category} value={category}>
            {ruleCategoryLabel(category)}
          </option>
        ))}
      </select>
      <p className="mt-1 text-xs text-gray-400">
        {valid
          ? "Gilt ab jetzt für diese Liste, auch für die übrigen Buchungen dieses Auszugs."
          : `Mindestens ${MIN_KEYWORD_LENGTH} Buchstaben oder Ziffern.`}
      </p>
      {income && (
        <p className="mt-1 text-xs text-amber-700">
          Gilt auch für Ausgaben mit diesem Stichwort. Bei einer Erstattung
          (z. B. REWE) wären künftige Einkäufe sonst falsch einsortiert.
        </p>
      )}
      <p className="mt-1 text-xs text-gray-500">{RULES_VISIBILITY_HINT}</p>
      {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
      <div className="mt-2 flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          disabled={busy}
          className="rounded-lg px-3 py-1.5 text-xs font-semibold text-gray-600 transition hover:bg-gray-100 disabled:opacity-50"
        >
          Abbrechen
        </button>
        <button
          type="button"
          onClick={onSave}
          disabled={busy || !valid}
          className="flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-gray-300"
        >
          {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          Merken
        </button>
      </div>
    </div>
  );
}

export default RememberMerchantForm;
