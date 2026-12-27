import { useEffect, useState, useSyncExternalStore } from "react";
import { Link, Route, Routes, useMatch } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import Home from "./pages/Home";
import ListView from "./pages/ListView";
import SnowToggle from "./components/SnowToggle";
import ThemeToggle from "./components/ThemeToggle";
import { createSnow } from "./snow";
import { applyTheme, getInitialTheme, type Theme } from "./theme";

function App() {
  // The back link only makes sense inside a list
  const inList = useMatch("/list/:id") !== null;

  const [theme, setTheme] = useState<Theme>(() => {
    const initial = getInitialTheme();
    applyTheme(initial);
    return initial;
  });
  const [snow] = useState(() => createSnow(theme));
  const snowing = useSyncExternalStore(snow.subscribe, snow.isRunning);
  useEffect(() => snow.setTheme(theme), [snow, theme]);

  function toggleTheme() {
    const next: Theme = theme === "dark" ? "light" : "dark";
    applyTheme(next);
    setTheme(next);
  }

  return (
    // The snow at the window edge is up to 80px high while someone works
    <div
      className={`min-h-screen bg-gray-50 text-gray-900 ${snowing ? "pb-20" : ""}`}
    >
      <div className="mx-auto flex max-w-2xl items-center justify-between px-4 pt-2">
        {inList ? (
          <Link
            to="/"
            className="inline-flex items-center gap-1 rounded-full px-2 py-2 text-sm text-gray-500 transition hover:bg-gray-200 hover:text-gray-900"
          >
            <ArrowLeft className="h-4 w-4" />
            Übersicht
          </Link>
        ) : (
          <span />
        )}
        <div className="flex items-center gap-1">
          <SnowToggle running={snowing} onToggle={snow.toggle} />
          <ThemeToggle theme={theme} onToggle={toggleTheme} />
        </div>
      </div>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/list/:id" element={<ListView />} />
      </Routes>
    </div>
  );
}

export default App;
