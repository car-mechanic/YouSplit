import { Moon, Sun } from "lucide-react";
import type { Theme } from "../theme";

interface ThemeToggleProps {
  theme: Theme;
  onToggle: () => void;
}

/** Small switch for light/dark; App holds the state because the snow follows it. */
function ThemeToggle({ theme, onToggle }: ThemeToggleProps) {
  const label = theme === "dark" ? "Helles Design" : "Dunkles Design";
  return (
    <button
      type="button"
      onClick={onToggle}
      title={label}
      aria-label={label}
      className="rounded-full p-2 text-gray-500 transition hover:bg-gray-200 hover:text-gray-900"
    >
      {theme === "dark" ? (
        <Sun className="h-5 w-5" />
      ) : (
        <Moon className="h-5 w-5" />
      )}
    </button>
  );
}

export default ThemeToggle;
