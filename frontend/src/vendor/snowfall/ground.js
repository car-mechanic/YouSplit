(() => {
  'use strict';

  const { SnowPile, SnowSurface } = globalThis.Snowfall;

  // Seconds with a visible tab.
  const START_DELAY = 4 * 60;
  const GROWTH_TIME = 176 * 60; // from the bare window edge to FULL, so the screen is full after 3 h
  const QUIET_TIME = 3 * 60;
  const GROWTH_TICK = 0.25;
  const HILL_CATCH_UP = 240;

  const FULL = 0.93; // mean height as a share of the window height
  const COVER = 40; // mean height that stays while the user works
  const COVER_SLACK = 8;
  const SAMPLES = 240;

  const smoothstep = (t) => {
    const c = Math.min(1, Math.max(0, t));
    return c * c * (3 - 2 * c);
  };

  /** Snow that fills the width of the window, so it has no round ends. */
  class GroundPile extends SnowPile {
    heightAt(x) {
      return this.depthAt(x);
    }

    // The growth schedule shapes the hills. Full creep would level them within the hours it takes.
    smoothing(steepness) {
      return 0.05 + 2 * steepness ** 2;
    }

    settleFlake() {}

    get mean() {
      return this.heights.reduce((sum, h) => sum + h, 0) / this.heights.length;
    }
  }

  function parseState(json) {
    try {
      const state = JSON.parse(json);
      const numbers = [state.age, state.quiet, state.height, state.seed, state.shift, ...state.samples];
      return numbers.every(Number.isFinite) && state.height > 0 && state.samples.length > 1 ? state : null;
    } catch {
      return null;
    }
  }

  /** Snow at the bottom edge of the window. It grows by the clock, not by the flakes that hit it. */
  class GroundSurface extends SnowSurface {
    #pending = 0;
    #slide = null;

    constructor(width, height, savedState = null) {
      const state = parseState(savedState);
      const top = state?.height ?? height;
      super({ left: 0, top, width }, top, state?.seed ?? Math.random() * 100, GroundPile);
      this.age = state?.age ?? 0;
      this.quiet = state?.quiet ?? 0; // seconds since the user last worked on the page
      this.shift = state?.shift ?? 0; // how far the shading has slid down with the snow
      if (!state) return;
      this.pile.fill(state.samples);
      this.fit(width, height);
      if (state.sliding) this.#collapse();
    }

    serialize() {
      const { age, quiet, shift } = this;
      const { seed } = this.pile;
      const samples = this.pile.sample(SAMPLES);
      return JSON.stringify({ age, quiet, height: this.top, seed, shift, sliding: this.#slide !== null, samples });
    }

    get #cover() {
      return Math.min(COVER, this.top * 0.08);
    }

    /** The thin cover keeps its size, only the snow above it scales with the window. */
    fit(width, height) {
      if (!width || !height) return;
      const sliding = this.#slide !== null;
      this.#slide = null;
      const cover = this.#cover;
      const scale = (height - cover) / (this.top - cover);
      this.place({ left: 0, top: height, width });
      this.pile.maxHeight = height;
      this.pile.reshape((h) => (h > cover ? cover + (h - cover) * scale : h));
      if (sliding) this.#collapse();
    }

    passTime(seconds) {
      this.age += seconds;
      this.quiet += seconds;
      if (this.age < START_DELAY || this.#slide) return;
      this.#pending += seconds;
      if (this.#pending < GROWTH_TICK) return;
      this.#grow(this.#pending);
      this.#pending = 0;
    }

    /** The user works on the page: high snow slides down to a thin cover. */
    disturb() {
      this.quiet = 0;
      if (!this.#slide && this.pile.mean > this.#cover + COVER_SLACK) this.#collapse();
    }

    /** Scheduled height of each column when the mean height is `progress` of the full height. */
    #targets(progress) {
      const { width, seed, heights } = this.pile;
      const full = this.top * FULL;
      const roomy = Math.min(1, width / (this.top * 0.9)); // a narrow window has no room for high slopes
      // The sides stand out early on and level out towards the end, otherwise they would leave the window.
      const sides = full * progress * ((1 - progress) ** 3 + 0.03) * roomy;
      const waves = Math.min(1, this.top / 1200) * (progress / (progress + 0.04));
      const drift = progress * 3;
      const hills = Array.from(heights, (_, i) => {
        const x = (i / (heights.length - 1)) * width;
        const left = 1.15 * smoothstep(1 - x / (width * 0.33));
        const right = 1.5 * smoothstep(1 - (width - x) / (width * 0.42));
        const wave =
          26 * Math.sin(x / 110 + seed + drift) +
          9 * Math.sin(x / 50 + seed * 2.3 - drift) +
          2.5 * Math.sin(x / 23 + seed * 3.7);
        return sides * (left + right) + waves * wave;
      });
      const mean = hills.reduce((sum, h) => sum + h, 0) / hills.length;
      return hills.map((h) => full * progress + h - mean);
    }

    #grow(seconds) {
      const { pile } = this;
      const { mean } = pile;
      if (mean >= this.#cover && this.quiet < QUIET_TIME) return;
      const full = this.top * FULL;
      const progress = mean / full;
      const next = Math.min(1, progress + seconds / GROWTH_TIME);
      if (next <= progress) return;

      const scheduled = this.#targets(progress);
      const target = this.#targets(next);
      const catchUp = Math.min(1, seconds / HILL_CATCH_UP);
      const gains = Array.from(pile.heights, (h, i) =>
        Math.max(0, target[i] - scheduled[i] + (scheduled[i] - h) * catchUp),
      );
      const total = gains.reduce((sum, gain) => sum + gain, 0);
      const scale = ((next - progress) * full * gains.length) / total;
      pile.reshape((h, i) => h + gains[i] * scale);
    }

    #collapse() {
      const { pile } = this;
      const { seed } = pile;
      const cover = this.#cover;
      const from = pile.heights.slice();
      const to = from.map((_, i) => cover * (1 + 0.2 * Math.sin(i / 31 + seed) + 0.1 * Math.sin(i / 13 + seed * 2)));
      const drop = Math.max(0, pile.mean - cover);
      this.#slide = { from, to, drop, time: 0, duration: 0.7 + 0.5 * Math.min(1, drop / 900), shift: this.shift };
    }

    step(dt, world) {
      const slide = this.#slide;
      if (!slide) {
        super.step(dt);
        return;
      }
      slide.time += dt;
      const t = Math.min(1, slide.time / slide.duration);
      const { pile } = this;
      // The snow comes down in lobes: some spots break loose a moment earlier than others.
      const fallen = (i) => {
        const delay = 0.06 + 0.04 * Math.sin(i / 52 + pile.seed) + 0.02 * Math.sin(i / 19 + pile.seed * 2);
        const s = Math.min(1, Math.max(0, (t - delay) / 0.88));
        return s * s * s * (s * (6 * s - 15) + 10);
      };
      pile.reshape((_, i) => slide.from[i] + (slide.to[i] - slide.from[i]) * fallen(i));
      this.shift = slide.shift + slide.drop * smoothstep(t);
      for (let n = 0; n < 4; n++) {
        const x = Math.random() * world.width;
        world.scatter(x, this.snowY(x), { count: 2, volume: 0, lift: 110, size: 1.8, vx: 0, vy: -20 });
      }
      if (t === 1) this.#slide = null;
    }
  }

  globalThis.Snowfall = { ...globalThis.Snowfall, GroundSurface };
})();
