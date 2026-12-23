import type { ReactNode } from "react";
import { AlertTriangle, BookmarkPlus } from "lucide-react";
import type { BankTransaction } from "../api";
import { bankRowId } from "../bankCategories";
import { formatDate, formatEuro } from "../format";

interface BankBookingRowProps {
  transaction: BankTransaction;
  title: string;
  checked?: boolean;
  /** Missing for income: it is shown but cannot be imported. */
  onToggle?: () => void;
  /** Missing if there is nothing to remember or the form is already open. */
  onRemember?: () => void;
  /** Category dropdown of a ticked booking, plain name for income. */
  category: ReactNode;
  /** Open "Händler merken" form. */
  rememberForm: ReactNode;
  /** Result of remembering the merchant that needs the user's attention. */
  notice?: string;
}

/** One booking of the bank statement preview. */
function BankBookingRow({
  transaction,
  title,
  checked = false,
  onToggle,
  onRemember,
  category,
  rememberForm,
  notice,
}: BankBookingRowProps) {
  const Container = onToggle ? "label" : "div";
  return (
    <li
      id={bankRowId(transaction.index)}
      tabIndex={-1}
      className="rounded-xl outline-none focus:ring-2 focus:ring-emerald-500"
    >
      <Container
        className={`flex items-start gap-3 rounded-xl border px-3 py-3 transition ${
          onToggle ? "cursor-pointer" : ""
        } ${
          checked
            ? "border-emerald-200 bg-emerald-50/60"
            : `border-gray-100 bg-white ${onToggle ? "hover:bg-gray-50" : ""}`
        }`}
      >
        {onToggle && (
          <input
            type="checkbox"
            checked={checked}
            onChange={onToggle}
            className="mt-1 h-4 w-4 shrink-0 accent-emerald-600"
          />
        )}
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
            <span className="mr-1 mt-1 inline-block rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700">
              Gleicher Betrag am selben Tag existiert schon
            </span>
          )}
          {transaction.sign_guessed && (
            <span className="mr-1 mt-1 inline-block rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700">
              Vorzeichen geschätzt
            </span>
          )}
          {transaction.uncertain && (
            <span className="mr-1 mt-1 inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700">
              <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
              {transaction.own_description === null
                ? "Vielleicht keine eigene Buchung"
                : "Händler gehört vielleicht zur nächsten Buchung"}
            </span>
          )}
        </span>
      </Container>
      {category}
      {notice && (
        <p
          role="status"
          className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800 sm:ml-7"
        >
          {notice}
        </p>
      )}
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
