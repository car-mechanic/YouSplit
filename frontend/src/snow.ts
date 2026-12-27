import type { Theme } from "./theme";
import { createSnowfall } from "./vendor/snowfall/snowfall.mjs";
import type { Snowfall } from "./vendor/snowfall/snowfall.mjs";

export const SNOW_STORAGE_KEY = "yousplit-snow";

/**
 * Binds the snow to the lifetime of a React component. `subscribe` and
 * `isRunning` fit `useSyncExternalStore`: the snow exists while someone
 * subscribes, so StrictMode's double mount leaves a single canvas.
 */
export function createSnow(initialTheme: Theme) {
  let theme = initialTheme;
  let snowfall: Snowfall | null = null;

  return {
    subscribe(onChange: () => void): () => void {
      const current = createSnowfall({
        // Only elements with at least `maxHeight` of free space above them
        // carry this attribute, otherwise the snow hides text.
        surfaces: "[data-snow]",
        maxHeight: 24,
        defaultOn: true,
        theme,
        storageKey: SNOW_STORAGE_KEY,
        // Below the menus (z-20) and dialogs (z-50)
        zIndex: 10,
        onChange,
      });
      snowfall = current;
      return () => {
        current.destroy();
        snowfall = null;
      };
    },
    isRunning: () => snowfall?.running ?? false,
    toggle: () => snowfall?.toggle(),
    setTheme(next: Theme) {
      theme = next;
      snowfall?.setTheme(next);
    },
  };
}
