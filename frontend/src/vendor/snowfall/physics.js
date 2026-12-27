// Classic scripts on purpose: they run from file:// and without a build step.
// ES module consumers import snowfall.mjs, which loads all parts and re-exports the global.
(() => {
  'use strict';

  // No DOM in here. Units: CSS pixels and seconds; snow volume is an area in px².

  const COLUMN = 4;
  const OVERHANG = 4;
  const REPOSE_SLOPE = 0.9;
  const GRAVITY = 1400;

  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

  /** Snow on top of one element. x is local: 0 is the left end of the pile. */
  class SnowPile {
    constructor(width, maxHeight, seed = 0) {
      this.width = width;
      this.maxHeight = maxHeight;
      this.seed = seed;
      this.version = 0; // changes with every visible change of the shape
      this.unseen = 0;
      this.heights = new Float32Array(Math.max(2, Math.ceil(width / COLUMN) + 1));
    }

    /** Counts a change of up to `amount` px. Tiny ones add up until they are worth a redraw. */
    changed(amount) {
      this.unseen += amount;
      if (this.unseen < 0.1) return;
      this.unseen = 0;
      this.version++;
    }

    depthAt(x) {
      const last = this.heights.length - 1;
      const pos = clamp(x / COLUMN, 0, last);
      const i = Math.min(Math.floor(pos), last - 1);
      return this.heights[i] + (this.heights[i + 1] - this.heights[i]) * (pos - i);
    }

    /** Visible height. The stored columns run flat to the ends, the rounding is applied here. */
    heightAt(x) {
      const toEnd = Math.min(x, this.width - x);
      if (toEnd <= 0) return 0;
      const depth = this.depthAt(x);
      const radius = Math.min(4 + depth * 0.8, this.width / 2);
      return toEnd >= radius ? depth : depth * Math.sqrt(1 - (1 - toEnd / radius) ** 2);
    }

    // Uneven on purpose, so a fully grown pile ends up as gentle hills, not a flat bar.
    growthLimitAt(x) {
      const s = this.seed;
      return this.maxHeight * (0.8 + 0.13 * Math.sin(x / 88 + s) + 0.07 * Math.sin(x / 37 + s * 2.3));
    }

    reshape(heightOf) {
      let most = 0;
      this.heights.forEach((h, i) => {
        this.heights[i] = clamp(heightOf(h, i), 0, this.maxHeight);
        most = Math.max(most, Math.abs(this.heights[i] - h));
      });
      this.changed(most);
    }

    #forColumns(x, radius, visit) {
      const from = clamp(Math.ceil((x - radius) / COLUMN), 0, this.heights.length - 1);
      const to = clamp(Math.floor((x + radius) / COLUMN), from, this.heights.length - 1);
      for (let i = from; i <= to; i++) visit(i, clamp((i * COLUMN - x) / radius, -1, 1));
    }

    #forKernel(x, radius, visit) {
      const weight = (t) => 1.001 + Math.cos(Math.PI * t);
      let sum = 0;
      this.#forColumns(x, radius, (i, t) => (sum += weight(t)));
      this.#forColumns(x, radius, (i, t) => visit(i, weight(t) / sum));
    }

    add(x, volume, radius) {
      if (!volume) return;
      this.#forKernel(x, radius, (i, share) => {
        this.heights[i] = Math.min(this.maxHeight, this.heights[i] + (volume * share) / COLUMN);
      });
      this.changed(volume / radius);
    }

    // Growth slows down towards the limit, so the pile never stops abruptly.
    settleFlake(x, volume) {
      const room = 1 - this.depthAt(x) / this.growthLimitAt(x);
      if (room > 0) this.add(x, volume * room, 22);
    }

    /** Skims up to `volume` around x, leaves `residue` px lying, returns the volume removed. */
    carve(x, volume, radius, residue = 0) {
      let removed = 0;
      this.#forKernel(x, radius, (i, share) => {
        const taken = clamp(this.heights[i] - residue, 0, (volume * share) / COLUMN);
        this.heights[i] -= taken;
        removed += taken * COLUMN;
      });
      this.changed(removed / COLUMN);
      return removed;
    }

    /** Clears a round hole centred `level` px above the base, plus everything above it. */
    dig(x, level, radius) {
      let removed = 0;
      this.#forColumns(x, radius, (i, t) => {
        const bottom = Math.max(0, level - radius * Math.sqrt(1 - t * t));
        const taken = Math.max(0, this.heights[i] - bottom);
        this.heights[i] -= taken;
        removed += taken * COLUMN;
      });
      this.changed(removed / COLUMN);
      return removed;
    }

    /** Keeps a dent under a ball of this radius. The displaced snow moves to both sides. */
    press(x, radius, dent, amount) {
      const shoulder = (this.depthAt(x - radius - 8) + this.depthAt(x + radius + 8)) / 2;
      const depth = Math.min(dent, shoulder * 0.55);
      let moved = 0;
      this.#forColumns(x, radius, (i, t) => {
        const taken = Math.max(0, this.heights[i] - (shoulder - depth * (1 - t * t))) * amount;
        this.heights[i] -= taken;
        moved += taken * COLUMN;
      });
      this.changed(moved / COLUMN);
      this.add(x - radius - 8, moved / 2, 12);
      this.add(x + radius + 8, moved / 2, 12);
    }

    peakAround(x, radius) {
      let peak = 0;
      this.#forColumns(x, radius, (i) => (peak = Math.max(peak, this.heights[i])));
      return peak;
    }

    // Rises with steepness: craters round off quickly, gentle hills persist.
    smoothing(steepness) {
      return 0.1 + 3 * steepness ** 2;
    }

    relax(dt) {
      const h = this.heights;
      const stable = REPOSE_SLOPE * COLUMN;
      const slide = Math.min(0.25, dt * 12);
      let most = 0;
      for (let pass = 0; pass < 3; pass++) {
        for (let i = 0; i < h.length - 1; i++) {
          const diff = h[i] - h[i + 1];
          const excess = Math.max(0, Math.abs(diff) - stable);
          const smoothing = this.smoothing(Math.min(1, Math.abs(diff) / stable));
          const move = Math.sign(diff) * excess * slide + diff * smoothing * dt;
          most = Math.max(most, Math.abs(move));
          h[i] -= move;
          h[i + 1] += move;
        }
      }
      this.changed(most);
    }

    sample(count) {
      const depth = (i) => this.depthAt((i / (count - 1)) * this.width);
      return Array.from({ length: count }, (_, i) => Math.round(depth(i) * 10) / 10);
    }

    fill(samples) {
      const last = this.heights.length - 1;
      for (let i = 0; i <= last; i++) {
        const pos = (i / last) * (samples.length - 1);
        const k = Math.min(Math.floor(pos), samples.length - 2);
        const height = samples[k] + (samples[k + 1] - samples[k]) * (pos - k);
        this.heights[i] = clamp(height, 0, this.maxHeight);
      }
      this.version++;
    }

    resized(width) {
      const pile = new this.constructor(width, this.maxHeight, this.seed);
      pile.fill(this.heights);
      return pile;
    }
  }

  /** Top edge of a page element in viewport coordinates, with the snow on it. */
  class SnowSurface {
    constructor({ left, top, width }, maxHeight, seed, Pile = SnowPile) {
      this.active = true;
      this.left = left - OVERHANG;
      this.top = top;
      this.pile = new Pile(width + 2 * OVERHANG, maxHeight, seed);
    }

    get width() {
      return this.pile.width;
    }

    place({ left, top, width }) {
      this.left = left - OVERHANG;
      this.top = top;
      const pileWidth = width + 2 * OVERHANG;
      if (Math.abs(pileWidth - this.width) >= 0.5) this.pile = this.pile.resized(pileWidth);
    }

    spans(x) {
      return this.active && x > this.left && x < this.left + this.width;
    }

    snowY(x) {
      return this.top - this.pile.heightAt(x - this.left);
    }

    add(x, volume, radius) {
      this.pile.add(x - this.left, volume, radius);
    }

    step(dt) {
      this.pile.relax(dt);
    }
  }

  const BALL_MAX_VOLUME = Math.PI * 24 ** 2;
  // Smaller rolls crumble back, so just crossing the snow with the mouse leaves no litter.
  const BALL_MIN_RADIUS = 8;
  const BALL_MAX_SPEED = 1900;
  const BURST_SPEED = 620;
  const MAX_BALLS = 10;
  const SEAT = 0.75;

  class Snowball {
    constructor(x, y, volume) {
      Object.assign(this, { x, y, volume, vx: 0, vy: 0, angle: 0, state: 'held' });
      this.surface = null;
      this.offset = 0; // from surface.left
      this.level = 0; // centre above surface.top
      this.head = null;
      this.gaze = { x: 0.6, y: 0.1 };
    }

    get radius() {
      return Math.sqrt(this.volume / Math.PI);
    }

    get speed() {
      return Math.hypot(this.vx, this.vy);
    }

    follow(targetX, targetY, dt) {
      const pull = 1 - Math.exp(-dt * 25);
      const dx = (targetX - this.x) * pull;
      const dy = (targetY - this.y) * pull;
      this.x += dx;
      this.y += dy;
      const blend = 1 - Math.exp(-dt * 18);
      this.vx += (dx / dt - this.vx) * blend;
      this.vy += (dy / dt - this.vy) * blend;
    }

    release() {
      const scale = Math.min(1, BALL_MAX_SPEED / (this.speed || 1));
      this.vx *= scale;
      this.vy *= scale;
      this.state = 'flying';
    }

    fly(dt) {
      this.vy += GRAVITY * dt;
      this.x += this.vx * dt;
      this.y += this.vy * dt;
      if (!this.head) this.angle += (this.vx * dt) / this.radius;
    }

    restOn(surface) {
      this.surface = surface;
      this.offset = this.x - surface.left;
      this.level = surface.top - this.y;
      this.vy = 0;
      this.state = 'resting';
    }

    carryHead(pointer, dt) {
      const { head } = this;
      head.x = this.x;
      head.y = this.y - this.radius * 0.78 - head.radius * 0.78;
      if (!pointer) return;
      const dx = pointer.x - head.x;
      const dy = pointer.y - head.y;
      const reach = Math.hypot(dx, dy) + 40;
      const blend = 1 - Math.exp(-dt * 9);
      head.gaze.x += (dx / reach - head.gaze.x) * blend;
      head.gaze.y += (dy / reach - head.gaze.y) * blend;
    }
  }

  const PUSH_RADIUS = 110;
  const FLAKE_VOLUME = 14;
  const MAX_CRUMBS = 300;

  // Skimming within this band rolls a ball; going deeper destroys the pile.
  const SKIM_ABOVE = 10;
  const SKIM_DEPTH = 14;
  const SKIM_LAYER = 11;
  const PACKING = 0.55; // rolled snow is denser than the loose pile
  const SKIM_RESIDUE = 3;
  const DIG_RADIUS = 18;
  const DIG_MEMORY = 0.25;
  const DIG_MAX_SCATTER = 500;

  const fallSpeed = (r) => 26 + r * 14;

  class SnowWorld {
    constructor(width, height, { maxHeight = 48, flakesOnScreen = false } = {}) {
      this.maxHeight = maxHeight;
      this.time = 0;
      this.surfaces = new Set();
      this.ground = null; // the surface at the bottom edge of the window, also part of `surfaces`
      this.flakes = [];
      this.crumbs = [];
      this.balls = []; // heads are not listed, they hang on their body
      this.held = null;
      this.rolling = null;
      this.pointer = null;
      this.digUntil = 0;
      this.resize(width, height, flakesOnScreen);
    }

    resize(width, height, flakesOnScreen = true) {
      this.width = width;
      this.height = height;
      this.ground?.fit(width, height);
      const count = Math.min(400, Math.round((width * height) / 11000));
      this.flakes.length = Math.min(this.flakes.length, count);
      while (this.flakes.length < count) {
        const y = Math.random() * height;
        this.flakes.push(this.#newFlake(flakesOnScreen ? y : y - height));
      }
    }

    #newFlake(y) {
      const r = 0.7 + 0.9 * Math.random() ** 2;
      const phase = Math.random() * 6.28;
      return { x: Math.random() * this.width, y, r, vx: 0, vy: fallSpeed(r), phase };
    }

    addSurface(box) {
      const surface = new SnowSurface(box, this.maxHeight, this.surfaces.size * 1.7 + 0.4);
      this.surfaces.add(surface);
      return surface;
    }

    addGround(surface) {
      this.ground = surface;
      this.surfaces.add(surface);
    }

    removeSurface(surface) {
      this.surfaces.delete(surface);
      if (this.rolling?.surface === surface) this.#stopRolling();
      for (const ball of this.balls) {
        if (ball.surface !== surface) continue;
        ball.surface = null;
        ball.state = 'flying';
      }
    }

    // --- Pointer ---

    /** `touching` is false for a pointer that must not affect lying snow, e.g. with a pressed button. */
    movePointer(x, y, touching = true) {
      if (!this.pointer) this.pointer = { x, y, lastX: x, lastY: y, vx: 0, vy: 0, touching };
      else Object.assign(this.pointer, { x, y, touching });
    }

    clearPointer() {
      this.pointer = null;
      this.#stopRolling();
    }

    ballAt(x, y) {
      const hits = (ball) =>
        ball && ball.radius >= BALL_MIN_RADIUS && Math.hypot(ball.x - x, ball.y - y) < ball.radius + 6;
      return this.balls.findLast((ball) => (hits(ball.head) || hits(ball)) && !this.#isHidden(ball));
    }

    #isHidden({ surface, x, y, radius, head }) {
      if (!surface || surface === this.ground) return false;
      const top = head ? head.y - head.radius : y - radius;
      return !surface.active || (this.ground !== null && this.ground.snowY(x) < top);
    }

    touchesSnow(x, y) {
      return this.#surfaceAt(x, y, SKIM_ABOVE) !== undefined;
    }

    /** Takes the ball under the pointer: a head alone, a body together with its head. */
    grab(x, y) {
      let ball = this.ballAt(x, y);
      if (!ball) return false;
      const { head } = ball;
      if (head && y < (head.y + head.radius + ball.y - ball.radius) / 2) {
        ball.head = null;
        this.balls.push(head);
        ball = head;
      }
      if (this.rolling === ball) this.rolling = null;
      ball.surface = null;
      ball.state = 'held';
      ball.vx = ball.vy = 0;
      this.held = ball;
      this.movePointer(x, y, false);
      return true;
    }

    release() {
      this.held?.release();
      this.held = null;
    }

    #surfaceAt(x, y, above) {
      let found;
      // The highest snow wins: ground snow can bury an element together with its pile.
      for (const s of this.surfaces) {
        if (!s.spans(x) || y <= s.snowY(x) - above || y >= s.top + 4) continue;
        if (!found || s.snowY(x) <= found.snowY(x)) found = s;
      }
      return found;
    }

    #trackPointer(dt) {
      const p = this.pointer;
      if (!p) return;
      const dx = p.x - p.lastX;
      const dy = p.y - p.lastY;
      const blend = Math.min(1, dt * 15);
      p.vx += (clamp(dx / dt, -1500, 1500) - p.vx) * blend;
      p.vy += (clamp(dy / dt, -1500, 1500) - p.vy) * blend;
      // Only real pointer movement counts. Otherwise scrolling would drag the piles through a resting cursor.
      if (p.touching && !this.held && (dx || dy)) {
        const steps = Math.ceil(Math.hypot(dx, dy) / 5);
        for (let i = 1; i <= steps; i++) {
          this.#touchSnow(p.lastX + (dx * i) / steps, p.lastY + (dy * i) / steps, dx / steps);
        }
      }
      if (!p.touching) this.#stopRolling();
      p.lastX = p.x;
      p.lastY = p.y;
    }

    #touchSnow(x, y, dx) {
      const reach = Math.max(SKIM_ABOVE, (this.rolling?.radius ?? 0) * 1.9);
      const surface = this.#surfaceAt(x, y, reach);
      if (!surface) {
        this.#stopRolling();
        return;
      }
      const { pile } = surface;
      const localX = x - surface.left;
      const height = pile.heightAt(localX);
      const depth = y - (surface.top - height);
      // Inside a hole the snow under the cursor is already gone, so the rim decides if digging goes on.
      const stillDigging =
        this.time < this.digUntil && y > surface.top - pile.peakAround(localX, DIG_RADIUS + 12) + SKIM_DEPTH / 2;
      if (stillDigging || depth > clamp(height, 6, SKIM_DEPTH)) {
        this.#stopRolling();
        this.#dig(surface, x, y);
      } else if (this.time >= this.digUntil) {
        this.#roll(surface, x, dx);
      }
    }

    #dig(surface, x, y) {
      const removed = surface.pile.dig(x - surface.left, surface.top - y, DIG_RADIUS);
      if (removed < 4) return;
      this.digUntil = this.time + DIG_MEMORY;
      const { vx, vy } = this.pointer;
      this.scatter(x, y - 6, {
        count: Math.min(14, 2 + removed / 22),
        volume: Math.min(DIG_MAX_SCATTER, removed * 0.3),
        lift: 150,
        size: 1.7,
        vx: vx * 0.12,
        vy: Math.min(0, vy * 0.12),
      });
    }

    #roll(surface, x, dx) {
      if (!this.rolling) {
        const lying = this.balls.find((b) => b.surface === surface && Math.abs(b.x - x) < b.radius);
        if (lying?.head) return;
        this.rolling = lying ?? new Snowball(x, surface.snowY(x), 0);
        if (!lying) this.balls.push(this.rolling);
        this.rolling.restOn(surface);
        this.rolling.state = 'rolling';
      }
      const ball = this.rolling;
      ball.vx = 0;
      ball.surface = surface;
      ball.offset = x - surface.left;
      ball.angle += dx / Math.max(4, ball.radius);
      const layer = Math.abs(dx) * SKIM_LAYER;
      const taken = surface.pile.carve(ball.offset, layer, Math.max(14, ball.radius * 0.9), SKIM_RESIDUE);
      ball.volume = Math.min(BALL_MAX_VOLUME, ball.volume + taken * PACKING);
    }

    #stopRolling() {
      const ball = this.rolling;
      if (!ball) return;
      this.rolling = null;
      ball.state = 'resting';
      if (ball.radius >= BALL_MIN_RADIUS) return;
      ball.surface.add(ball.x, ball.volume / PACKING, 16);
      this.#remove(ball);
    }

    // --- Simulation ---

    step(dt) {
      this.time += dt;
      this.#trackPointer(dt);
      this.#stepFlakes(dt);
      if (this.held) this.held.follow(this.pointer.x, this.pointer.y, dt);
      this.#stepBalls(dt);
      this.#stepCrumbs(dt);
      for (const surface of this.surfaces) surface.step(dt, this);
    }

    /** The surface whose snow a point falls onto when it moves down from `fromY` to `toY`. */
    #landing(x, fromY, toY, tolerance) {
      for (const surface of this.surfaces) {
        if (!surface.spans(x)) continue;
        const snowY = surface.snowY(x);
        // Nothing can be below the ground snow, so whatever is inside it has landed.
        if (toY >= snowY && (surface === this.ground || fromY <= snowY + tolerance)) return surface;
      }
      return null;
    }

    #stepFlakes(dt) {
      const wind = 12 * Math.sin(this.time * 0.13) + 8 * Math.sin(this.time * 0.37);
      const p = this.pointer;
      for (const flake of this.flakes) {
        const calm = Math.min(1, dt * 2);
        flake.vx += (wind + 14 * Math.sin(this.time * 0.9 + flake.phase) - flake.vx) * calm;
        flake.vy += (fallSpeed(flake.r) - flake.vy) * calm;
        if (p) {
          const dx = flake.x - p.x;
          const dy = flake.y - p.y;
          const distance = Math.hypot(dx, dy) || 1;
          if (distance < PUSH_RADIUS) {
            const force = (1 - distance / PUSH_RADIUS) ** 2 * dt;
            flake.vx += ((dx / distance) * 600 + p.vx * 2.5) * force;
            flake.vy += ((dy / distance) * 600 + p.vy * 2.5) * force;
          }
        }
        const fromY = flake.y;
        flake.x += flake.vx * dt;
        flake.y += flake.vy * dt;
        if (flake.x < -5) flake.x = this.width + 5;
        else if (flake.x > this.width + 5) flake.x = -5;
        const surface = this.#landing(flake.x, fromY, flake.y, 3);
        surface?.pile.settleFlake(flake.x - surface.left, FLAKE_VOLUME);
        if (!surface && flake.y <= this.height + 5) continue;
        // The way saved by high ground snow is added on top. Otherwise the flakes would crowd in the space left.
        Object.assign(flake, this.#newFlake(surface && surface === this.ground ? flake.y - this.height - 5 : -5));
      }
    }

    #stepBalls(dt) {
      for (const ball of [...this.balls]) {
        // A burst can take a neighbour with it.
        if (!this.balls.includes(ball)) continue;
        if (ball.state === 'flying') this.#flyBall(ball, dt);
        else if (ball.state !== 'held') this.#restBall(ball, dt);
        if (ball.head) ball.carryHead(this.pointer, dt);
      }
      const lying = this.balls.filter((ball) => ball.state === 'resting');
      if (lying.length > MAX_BALLS) this.#burst(lying.find((ball) => !ball.head) ?? lying[0]);
    }

    #flyBall(ball, dt) {
      const fromY = ball.y;
      ball.fly(dt);
      const { radius } = ball;
      const hard = ball.speed > BURST_SPEED;
      if (this.#hitBall(ball, hard)) return;

      if (ball.x < radius || ball.x > this.width - radius) {
        ball.x = clamp(ball.x, radius, this.width - radius);
        if (hard) return this.#burst(ball);
        ball.vx *= -0.3;
      }
      if (ball.vy < 0) return;
      // The tolerance also catches a ball that is let go while it already sticks in the snow.
      const seat = radius * SEAT;
      const surface = this.#landing(ball.x, fromY + seat, ball.y + seat, radius * 1.6);
      const isBare = surface && surface === this.ground && this.height - surface.snowY(ball.x) < radius - seat;
      if (!surface || isBare) {
        if (ball.y > this.height - radius) this.#burst(ball, this.ground);
        return;
      }
      if (hard) this.#burst(ball, surface);
      else ball.restOn(surface);
    }

    /** Returns true if the ball ended its flight on another one. */
    #hitBall(ball, hard) {
      for (const other of this.balls) {
        if (other === ball || other.state !== 'resting' || !other.surface.active) continue;
        for (const part of other.head ? [other, other.head] : [other]) {
          const dx = ball.x - part.x;
          const dy = ball.y - part.y;
          const distance = Math.hypot(dx, dy) || 1;
          const reach = ball.radius + part.radius;
          if (distance >= reach) continue;
          if (hard) {
            this.#burst(other, other.surface);
            this.#burst(ball);
            return true;
          }
          if (!other.head && !ball.head && dy < 0 && Math.abs(dx) < reach * 0.7) {
            other.head = ball;
            other.vx = 0;
            ball.surface = null;
            this.#remove(ball);
            return true;
          }
          const nx = Math.abs(dx) < 1 ? 1 : dx / distance;
          const ny = dy / distance;
          ball.x = part.x + nx * reach;
          ball.y = part.y + ny * reach;
          const into = Math.min(0, ball.vx * nx + ball.vy * ny);
          ball.vx -= into * nx;
          ball.vy -= into * ny;
        }
      }
      return false;
    }

    #restBall(ball, dt) {
      const { surface, radius } = ball;
      if (ball.state === 'resting') {
        for (const other of this.balls) {
          if (other === ball || other.surface !== surface || other.state !== 'resting') continue;
          const gap = ball.offset - other.offset;
          if (Math.abs(gap) < (radius + other.radius) * 0.85) ball.offset += (gap < 0 ? -50 : 50) * dt;
        }
        ball.vx *= Math.exp(-dt * 5);
        ball.offset += ball.vx * dt;
        if (!ball.head) ball.angle += (ball.vx * dt) / radius;
        if (Math.abs(ball.vx) > 40 && (ball.offset < 0 || ball.offset > surface.width)) {
          ball.surface = null;
          ball.state = 'flying';
          return;
        }
        const weight = Math.hypot(radius, ball.head?.radius ?? 0);
        const dent = clamp((weight - 8) * 0.7, 0, 18);
        if (dent) surface.pile.press(ball.offset, radius, dent, 1 - Math.exp(-dt * 6));
      }
      const margin = Math.min(radius * 0.6, surface.width / 2);
      ball.offset = clamp(ball.offset, margin, surface.width - margin);
      const seated = surface.pile.heightAt(ball.offset) + radius * SEAT;
      ball.level += (seated - ball.level) * (1 - Math.exp(-dt * 18));
      ball.x = surface.left + ball.offset;
      ball.y = surface.top - ball.level;
    }

    #remove(ball) {
      this.balls.splice(this.balls.indexOf(ball), 1);
    }

    #burst(ball, surface = ball.surface) {
      this.#remove(ball);
      for (const part of ball.head ? [ball, ball.head] : [ball]) {
        const { x, y, volume, radius } = part;
        surface?.add(x, volume * 0.45, radius * 2);
        this.scatter(x, surface ? Math.min(y, surface.snowY(x) - 2) : y, {
          count: 14 + radius,
          volume: volume * 0.5,
          lift: 130 + ball.speed * 0.12,
          size: 1.4 + radius * 0.05,
          vx: ball.vx * 0.15,
          vy: 0,
        });
      }
    }

    // Half of the particles are chunks that carry the snow, the others are dust that fades in the air.
    scatter(x, y, { count, volume, lift, size, vx, vy }) {
      const chunks = Math.ceil(count / 2);
      for (let i = 0; i < chunks * 2; i++) {
        const chunk = i < chunks;
        const direction = Math.random() * Math.PI * 2;
        const speed = lift * (0.25 + Math.random()) * (chunk ? 1 : 0.6);
        this.crumbs.push({
          x: x + (Math.random() - 0.5) * 12,
          y: y + (Math.random() - 0.5) * 8,
          vx: vx + Math.cos(direction) * speed * 0.8,
          vy: vy - Math.abs(Math.sin(direction)) * speed,
          r: size * (chunk ? 0.6 + Math.random() * 0.8 : 0.4 + Math.random() * 0.4),
          phase: direction,
          volume: chunk ? volume / chunks : 0,
          life: chunk ? 3 : 0.4 + Math.random() * 0.6,
        });
      }
      this.crumbs.splice(0, this.crumbs.length - MAX_CRUMBS);
    }

    #stepCrumbs(dt) {
      this.crumbs = this.crumbs.filter((crumb) => {
        crumb.life -= dt;
        crumb.vy += GRAVITY * (crumb.volume ? 0.6 : 0.2) * dt;
        const fromY = crumb.y;
        crumb.x += crumb.vx * dt;
        crumb.y += crumb.vy * dt;
        if (crumb.life <= 0 || crumb.y > this.height + 10) return false;
        const surface = crumb.vy > 0 ? this.#landing(crumb.x, fromY, crumb.y, 40) : null;
        if (surface && crumb.volume) surface.add(crumb.x, crumb.volume, 14);
        return !surface;
      });
    }
  }

  globalThis.Snowfall = { ...globalThis.Snowfall, SnowPile, SnowSurface, SnowWorld };
})();
