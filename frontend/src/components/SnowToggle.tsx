import { Snowflake } from "lucide-react";

interface SnowToggleProps {
  running: boolean;
  onToggle: () => void;
}

/** Switches the snowfall; purely presentational, the state lives in snow.ts. */
function SnowToggle({ running, onToggle }: SnowToggleProps) {
  return (
    <button
      type="button"
      onClick={onToggle}
      title={running ? "Schnee ausschalten" : "Schnee einschalten"}
      aria-label="Schneefall"
      aria-pressed={running}
      className={`rounded-full p-2 transition ${
        running
          ? "bg-emerald-100 text-emerald-600 hover:bg-emerald-200"
          : "text-gray-500 hover:bg-gray-200 hover:text-gray-900"
      }`}
    >
      <Snowflake className="h-5 w-5" />
    </button>
  );
}

export default SnowToggle;
