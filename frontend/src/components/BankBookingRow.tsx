import type { ReactNode } from "react";
import { BookmarkPlus } from "lucide-react";
import type { BankTransaction } from "../api";
import { formatDate, formatEuro } from "../format";

interface BankBookingRowProps {
  transaction: BankTransaction;
  title: string;
  checked: boolean;
  onToggle: () => void;
  /** Missing if there is nothing to remember or the form is already open. */
  onRemember?: () => void;
  /** Category dropdown of a ticked booking. */
  category: ReactNode;
  /** Open "Händler merken" form. */
  rememberForm: ReactNode;
}

/** One booking of the bank statement preview. */
function BankBookingRow({
  transaction,
  title,
  checked,
  onToggle,
  onRemember,
  category,
  rememberForm,
}: BankBookingRowProps) {
  return (
    <li>
      <label
        className={`flex cursor-pointer items-start gap-3 rounded-xl border px-3 py-3 transition ${
          checked
            ? "border-emerald-200 bg-emerald-50/60"
            : "border-gray-100 bg-white hover:bg-gray-50"
        }`}
      >
        <input
          type="checkbox"
          checked={checked}
          onChange={onToggle}
          className="mt-1 h-4 w-4 shrink-0 accent-emerald-600"
        />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-3">
            <span className="truncate text-sm font-semibold text-gray-900">
              {title}
            </span>
            <span className="shrink-0 text-sm font-semibold tabular-nums text-gray-900">
              {formatEuro(Math.abs(transaction.amount))}
            </span>
          </span>
          <span className="mt-0.5 line-clamp-2 text-xs text-gray-500">
            {transaction.booking_date
              ? `${formatDate(transaction.booking_date)} · `
              : ""}
            {transaction.description}
          </span>
          {transaction.duplicate && (
            <span className="mt-1 inline-block rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700">
              Gleicher Betrag am selben Tag existiert schon
            </span>
          )}
        </span>
      </label>
      {category}
      {onRemember && (
        <button
          type="button"
          onClick={onRemember}
          className="ml-10 mt-1 inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:underline"
        >
          <BookmarkPlus className="h-3.5 w-3.5" />
          Händler merken
        </button>
      )}
      {rememberForm}
    </li>
  );
}

export default BankBookingRow;
