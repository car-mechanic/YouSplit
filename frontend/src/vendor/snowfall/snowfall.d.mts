export type SnowfallTheme = 'light' | 'dark' | 'auto';

/** A CSS selector or a function that returns the elements. */
export type SnowfallSurfaces = string | (() => Element | Iterable<Element | null | undefined> | null | undefined);

export interface SnowfallOptions {
  /** Elements that collect snow on their top edge. Without a match it only snows. */
  surfaces?: SnowfallSurfaces;
  /** Starts by itself as long as the user has not made a choice, but not with `prefers-reduced-motion`. Default: `false`. */
  defaultOn?: boolean;
  /** `auto` (default) follows `prefers-color-scheme`. */
  theme?: SnowfallTheme;
  /** Storage key for the user's on/off choice. Default: `snowfall`. */
  storageKey?: string;
  /** Maximum snow depth on the surfaces in CSS pixels. Default: `48`. */
  maxHeight?: number;
  /** Snow also piles up at the bottom edge of the window. Default: `true`. */
  ground?: boolean;
  /** Default: `9999`. */
  zIndex?: number;
  /** Called after start and stop, not for the automatic start inside `createSnowfall`. */
  onChange?: (running: boolean) => void;
}

export interface Snowfall {
  readonly running: boolean;
  /** Starts the snow and remembers it. */
  start(): void;
  /** Stops the snow, clears the piles and remembers it. */
  stop(): void;
  toggle(): void;
  setTheme(theme: SnowfallTheme): void;
  /** Removes canvas, loop and listeners but keeps the remembered state. */
  destroy(): void;
}

export function createSnowfall(options?: SnowfallOptions): Snowfall;
