import { useState } from "react";
import { ChevronDown, Store, Trash2 } from "lucide-react";
import type { CategoryRule } from "../api";
import { RULE_CATEGORY_FOOD, ruleCategoryLabel } from "../categories";
import { RULES_VISIBILITY_HINT } from "../merchantRules";

interface RememberedMerchantsProps {
  rules: CategoryRule[];
  error: string | null;
  disabled: boolean;
  onDelete: (rule: CategoryRule) => void;
}

/** Collapsible overview of the remembered merchants of a list. */
function RememberedMerchants({
  rules,
  error,
  disabled,
  onDelete,
}: RememberedMerchantsProps) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-5">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        className="flex w-full items-center justify-between rounded-xl border border-gray-200 px-4 py-3 text-sm font-medium text-gray-700 transition hover:bg-gray-50"
      >
        <span className="flex items-center gap-2">
          <Store className="h-4 w-4 text-gray-400" />
          Gemerkte Händler ({rules.length})
        </span>
        <ChevronDown
          className={`h-4 w-4 text-gray-400 transition ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>
      {open && (
        <p className="mt-2 text-xs text-gray-500">{RULES_VISIBILITY_HINT}</p>
      )}
      {open &&
        (rules.length === 0 ? (
          <p className="mt-2 rounded-xl bg-gray-50 px-4 py-3 text-xs text-gray-500">
            Noch keine Händler gemerkt. In der Vorschau kannst du bei
            unerkannten oder falsch erkannten Buchungen „Händler merken“
            wählen.
          </p>
        ) : (
          <ul className="mt-2 space-y-1">
            {rules.map((rule) => (
              <li
                key={rule.id}
                className="flex items-center gap-3 rounded-xl border border-gray-100 px-3 py-2"
              >
                <span className="min-w-0 flex-1 truncate text-sm text-gray-900">
                  {rule.recipient_keyword}
                </span>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${
                    rule.category === RULE_CATEGORY_FOOD
                      ? "bg-emerald-100 text-emerald-700"
                      : "bg-gray-100 text-gray-600"
                  }`}
                >
                  {ruleCategoryLabel(rule.category)}
                </span>
                <button
                  type="button"
                  onClick={() => onDelete(rule)}
                  disabled={disabled}
                  aria-label={`„${rule.recipient_keyword}“ vergessen`}
                  title="Vergessen"
                  className="shrink-0 rounded-lg p-1 text-gray-400 transition hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        ))}
      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
    </div>
  );
}

export default RememberedMerchants;
