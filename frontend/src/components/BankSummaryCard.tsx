import { AlertTriangle } from "lucide-react";
import type { BankSummary } from "../bankGroups";
import { formatEuro } from "../format";

interface BankSummaryCardProps {
  summary: BankSummary;
}

/** Income, expenses and difference of the whole bank statement. */
function BankSummaryCard({ summary }: BankSummaryCardProps) {
  const entries = [
    ["Einnahmen", summary.income],
    ["Ausgaben", summary.expenses],
    ["Differenz", summary.balance],
  ] as const;
  return (
    <div className="mb-4 rounded-xl border border-gray-200 px-4 py-3">
      <dl className="grid grid-cols-3 gap-3">
        {entries.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-gray-500">{label}</dt>
            <dd className="text-sm font-semibold tabular-nums text-gray-900">
              {formatEuro(value)}
            </dd>
          </div>
        ))}
      </dl>
      {summary.signGuessed && (
        <p className="mt-2 flex items-center gap-1 text-xs text-amber-700">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          Vorzeichen teils geschätzt
        </p>
      )}
    </div>
  );
}

export default BankSummaryCard;
