import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SnowToggle from "./components/SnowToggle";
import { createSnow, SNOW_STORAGE_KEY } from "./snow";
import { createSnowfall } from "./vendor/snowfall/snowfall.mjs";
import type { SnowfallOptions } from "./vendor/snowfall/snowfall.mjs";

// The tests run without a DOM, so the canvas part is replaced. Whether the snow
// starts by itself is still decided by the real module.
vi.mock("./vendor/snowfall/snowfall.mjs", async (importOriginal) => {
  await importOriginal();
  const { startsByItself } = (
    globalThis as unknown as {
      Snowfall: {
        startsByItself: (
          saved: string | null,
          defaultOn: boolean,
          reducedMotion: boolean,
        ) => boolean;
      };
    }
  ).Snowfall;
  return {
    createSnowfall: vi.fn((options: SnowfallOptions) => {
      let running = startsByItself(
        localStorage.getItem(options.storageKey!),
        options.defaultOn!,
        reducedMotion,
      );
      return {
        get running() {
          return running;
        },
        toggle() {
          running = !running;
          localStorage.setItem(options.storageKey!, running ? "1" : "0");
          options.onChange?.(running);
        },
        setTheme: vi.fn(),
        destroy: vi.fn(() => {
          running = false;
        }),
      };
    }),
  };
});

let reducedMotion = false;
const lastSnowfall = () => vi.mocked(createSnowfall).mock.results.at(-1)!.value;
const lastOptions = () => vi.mocked(createSnowfall).mock.lastCall![0]!;

beforeEach(() => {
  const data = new Map<string, string>();
  reducedMotion = false;
  vi.mocked(createSnowfall).mockClear();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("createSnow", () => {
  it("schneit ohne gespeicherte Wahl", () => {
    const snow = createSnow("light");
    snow.subscribe(() => {});
    expect(snow.isRunning()).toBe(true);
  });

  it("bleibt aus, wenn der Nutzer den Schnee ausgeschaltet hat", () => {
    localStorage.setItem(SNOW_STORAGE_KEY, "0");
    const snow = createSnow("light");
    snow.subscribe(() => {});
    expect(snow.isRunning()).toBe(false);
  });

  it("startet bei reduzierter Bewegung nicht von selbst", () => {
    reducedMotion = true;
    const snow = createSnow("light");
    snow.subscribe(() => {});
    expect(snow.isRunning()).toBe(false);
  });

  it("meldet das Umschalten und merkt es sich", () => {
    const onChange = vi.fn();
    const snow = createSnow("light");
    const unsubscribe = snow.subscribe(onChange);
    snow.toggle();
    expect(snow.isRunning()).toBe(false);
    expect(onChange).toHaveBeenCalledOnce();

    unsubscribe();
    snow.subscribe(onChange);
    expect(snow.isRunning()).toBe(false);
  });

  it("gibt das Design beim Start und zur Laufzeit weiter", () => {
    const snow = createSnow("dark");
    const unsubscribe = snow.subscribe(() => {});
    expect(lastOptions().theme).toBe("dark");

    snow.setTheme("light");
    expect(lastSnowfall().setTheme).toHaveBeenCalledWith("light");

    // StrictMode mounts twice: the second instance needs the current theme
    unsubscribe();
    snow.subscribe(() => {});
    expect(lastOptions().theme).toBe("light");
  });

  it("räumt beim Abmelden auf", () => {
    const snow = createSnow("light");
    const unsubscribe = snow.subscribe(() => {});
    const { destroy } = lastSnowfall();
    unsubscribe();
    expect(destroy).toHaveBeenCalledOnce();
    expect(snow.isRunning()).toBe(false);
    expect(() => snow.toggle()).not.toThrow();
  });
});

describe("SnowToggle", () => {
  it("zeigt den Zustand über aria-pressed und die Beschriftung", () => {
    const on = renderToStaticMarkup(<SnowToggle running onToggle={() => {}} />);
    const off = renderToStaticMarkup(
      <SnowToggle running={false} onToggle={() => {}} />,
    );
    expect(on).toContain('aria-pressed="true"');
    expect(on).toContain("Schnee ausschalten");
    expect(off).toContain('aria-pressed="false"');
    expect(off).toContain("Schnee einschalten");
  });

  it("schaltet beim Klick um", () => {
    const onToggle = vi.fn();
    SnowToggle({ running: true, onToggle }).props.onClick();
    expect(onToggle).toHaveBeenCalledOnce();
  });
});
