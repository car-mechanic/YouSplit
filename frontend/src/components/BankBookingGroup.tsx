import { useId } from "react";
import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { formatEuro } from "../format";

interface BankBookingGroupProps {
  title: string;
  count: number;
  total: number;
  /** Ticked rows, visible in the header because the group may be collapsed. */
  selectedCount?: number;
  open: boolean;
  onToggleOpen: () => void;
  allSelected?: boolean;
  /** Missing if there is nothing to select at once. */
  onSelectAll?: (checked: boolean) => void;
  /** The rows as `<li>` elements, or a note if the group is empty. */
  children: ReactNode;
}

/** Collapsible group of bookings in the bank statement preview. */
function BankBookingGroup({
  title,
  count,
  total,
  selectedCount = 0,
  open,
  onToggleOpen,
  allSelected = false,
  onSelectAll,
  children,
}: BankBookingGroupProps) {
  const contentId = useId();
  return (
    <section className="mt-3">
      <div className="flex items-center gap-3 rounded-xl border border-gray-200 pr-4 transition hover:bg-gray-50">
        <button
          type="button"
          onClick={onToggleOpen}
          aria-expanded={open}
          aria-controls={contentId}
          className="flex min-w-0 flex-1 items-center gap-2 py-3 pl-4 text-left text-sm text-gray-700"
        >
          <ChevronDown
            className={`h-4 w-4 shrink-0 text-gray-400 transition ${
              open ? "rotate-180" : ""
            }`}
          />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-semibold text-gray-900">
              {title} ({count})
            </span>
            {selectedCount > 0 && (
              <span className="block text-xs text-emerald-700">
                {selectedCount} ausgewählt
              </span>
            )}
          </span>
          <span className="shrink-0 font-semibold tabular-nums">
            {formatEuro(total)}
          </span>
        </button>
        {onSelectAll && (
          <button
            type="button"
            onClick={() => onSelectAll(!allSelected)}
            className="shrink-0 text-xs font-medium text-emerald-700 hover:underline"
          >
            {allSelected ? "Keine auswählen" : "Alle auswählen"}
            <span className="sr-only"> in {title}</span>
          </button>
        )}
      </div>
      <div id={contentId} hidden={!open}>
        {open && <ul className="mt-2 space-y-2">{children}</ul>}
      </div>
    </section>
  );
}

export default BankBookingGroup;
