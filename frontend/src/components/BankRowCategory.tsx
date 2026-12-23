import { bankCategoryId } from "../bankCategories";
import CategorySelect from "./CategorySelect";

interface BankRowCategoryProps {
  index: number;
  /** Title of the booking, tells the dropdowns apart for screen readers. */
  title: string;
  value: string;
  options: string[];
  onChange: (category: string) => void;
}

/** Labelled category dropdown below a ticked booking of the import preview. */
function BankRowCategory({
  index,
  title,
  value,
  options,
  onChange,
}: BankRowCategoryProps) {
  const id = bankCategoryId(index);
  return (
    <div className="mt-2 sm:ml-7">
      <label
        htmlFor={id}
        className="mb-1 block text-xs font-medium text-gray-700"
      >
        Kategorie<span className="sr-only"> für {title}</span>
      </label>
      <CategorySelect
        id={id}
        value={value}
        options={options}
        onChange={onChange}
      />
    </div>
  );
}

export default BankRowCategory;
