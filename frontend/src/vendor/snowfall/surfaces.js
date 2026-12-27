(() => {
  'use strict';

  const SAMPLES = 96;
  const MIN_WIDTH = 24;
  // Safety net for movements that no event reports, e.g. a style sheet that finished loading.
  const RECHECK_MS = 500;
  const ANIMATION_MS = 700;

  function clippingAncestors(element) {
    const found = [];
    for (let node = element.parentElement; node && node !== document.body; node = node.parentElement) {
      if (node !== document.documentElement && getComputedStyle(node).overflowY !== 'visible') found.push(node);
    }
    return found;
  }

  function parsePiles(json) {
    try {
      const valid = (samples) => Array.isArray(samples) && samples.length > 1 && samples.every(Number.isFinite);
      return new Map(JSON.parse(json).filter(([index, samples]) => Number.isInteger(index) && valid(samples)));
    } catch {
      return new Map();
    }
  }

  /** Keeps the surfaces of a SnowWorld in line with the page elements. Reads layout only after a hint. */
  function trackSurfaces(world, source, savedPiles, signal) {
    const tracked = new Map();
    // Piles of vanished elements by list position. The element that takes the position inherits the snow.
    const orphans = parsePiles(savedPiles);
    let listDirty = true;
    let layoutDirty = true;
    let measureUntil = 0;
    let nextCheck = 0;

    const find = () => {
      const result = typeof source === 'function' ? source() : document.querySelectorAll(source);
      if (!result) return [];
      return result instanceof Element ? [result] : [...result].filter(Boolean);
    };

    function boxOf({ element, clips }) {
      const { left, top, width } = element.getBoundingClientRect();
      const visible = clips.every((clip) => {
        const box = clip.getBoundingClientRect();
        return top >= box.top && top <= box.bottom;
      });
      return { left, top, width, visible: visible && width >= MIN_WIDTH };
    }

    function syncList() {
      const elements = find();
      const wanted = new Set(elements);
      for (const [element, entry] of tracked) {
        if (wanted.has(element)) continue;
        if (entry.surface) {
          orphans.set(entry.index, entry.surface.pile.sample(SAMPLES));
          world.removeSurface(entry.surface);
        }
        resizeObserver.unobserve(element);
        tracked.delete(element);
      }
      elements.forEach((element, index) => {
        const entry = tracked.get(element);
        if (entry) {
          entry.index = index;
          return;
        }
        tracked.set(element, { element, index, clips: clippingAncestors(element), surface: null });
        resizeObserver.observe(element);
      });
    }

    function measure() {
      for (const entry of tracked.values()) {
        const box = boxOf(entry);
        if (!entry.surface) {
          // Elements in closed panels get their pile when they first have a size.
          if (box.width < MIN_WIDTH) continue;
          entry.surface = world.addSurface(box);
          const inherited = orphans.get(entry.index);
          if (inherited) entry.surface.pile.fill(inherited);
          orphans.delete(entry.index);
        } else if (box.width >= MIN_WIDTH) {
          entry.surface.place(box);
        }
        entry.surface.active = box.visible;
      }
    }

    const markLayout = () => (layoutDirty = true);
    const markAnimation = () => (measureUntil = performance.now() + ANIMATION_MS);
    const options = { capture: true, passive: true, signal };
    window.addEventListener('scroll', markLayout, options);
    window.addEventListener('resize', markLayout, options);
    window.addEventListener('load', markLayout, options); // images and fonts shift the layout
    window.addEventListener('transitionrun', markAnimation, options);
    window.addEventListener('animationstart', markAnimation, options);

    const resizeObserver = new ResizeObserver(markLayout);
    resizeObserver.observe(document.body);
    const mutationObserver = new MutationObserver(() => (listDirty = true));
    mutationObserver.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'id', 'hidden', 'open'],
    });
    signal.addEventListener('abort', () => {
      resizeObserver.disconnect();
      mutationObserver.disconnect();
    });

    return {
      update(now) {
        if (!listDirty && !layoutDirty && now > measureUntil && now < nextCheck) return;
        if (listDirty) syncList();
        measure();
        listDirty = layoutDirty = false;
        nextCheck = now + RECHECK_MS;
      },
      serialize() {
        const piles = new Map(orphans);
        for (const { index, surface } of tracked.values()) {
          if (surface) piles.set(index, surface.pile.sample(SAMPLES));
        }
        return JSON.stringify([...piles]);
      },
    };
  }

  globalThis.Snowfall = { ...globalThis.Snowfall, trackSurfaces };
})();
