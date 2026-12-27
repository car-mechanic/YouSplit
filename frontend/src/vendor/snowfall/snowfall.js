(() => {
  'use strict';

  const { SnowWorld, GroundSurface, createPainter, trackSurfaces } = globalThis.Snowfall;

  // A native dialog also is the event target of its ::backdrop.
  const DIALOG = 'dialog,[role="dialog"],[role="alertdialog"],[aria-modal="true"]';
  const INTERACTIVE = [
    DIALOG,
    'a[href]', 'button', 'input', 'select', 'textarea', 'label', 'summary', 'option', 'img',
    'iframe', 'video', 'audio', '[contenteditable]:not([contenteditable="false"])',
    '[tabindex]:not([tabindex="-1"])', '[draggable="true"]', '[role="button"]', '[role="link"]',
    '[role="tab"]', '[role="menuitem"]', '[role="option"]', '[role="checkbox"]', '[role="switch"]',
    '[role="slider"]',
  ].join(',');

  function isOverText(element, x, y) {
    const range = document.createRange();
    return [...element.childNodes].some((node) => {
      if (node.nodeType !== Node.TEXT_NODE || !node.data.trim()) return false;
      range.selectNodeContents(node);
      return [...range.getClientRects()].some(
        (box) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom,
      );
    });
  }

  const elementPath = (event) => event.composedPath().filter((node) => node instanceof Element);
  const isWithin = (path, selector) => path.some((element) => element.matches(selector));

  function belongsToPage(event) {
    const path = elementPath(event);
    if (!path.length) return true;
    return (
      event.clientX >= document.documentElement.clientWidth || // page scrollbar
      isWithin(path, INTERACTIVE) ||
      // Catches elements that are only clickable through a script handler.
      getComputedStyle(path[0]).cursor === 'pointer' ||
      isOverText(path[0], event.clientX, event.clientY)
    );
  }

  // Accessing the storage objects can throw (blocked cookies, sandboxed frames).
  function readStorage(area, key) {
    try {
      return window[area].getItem(key);
    } catch {
      return null;
    }
  }

  function writeStorage(area, key, value) {
    try {
      window[area].setItem(key, value);
    } catch {
      // Snow still works, it just is not remembered.
    }
  }

  /** The user's saved choice wins. Without one `defaultOn` decides, unless motion should be reduced. */
  function startsByItself(saved, defaultOn, reducedMotion) {
    return saved === '1' || (saved !== '0' && defaultOn && !reducedMotion);
  }

  // Pressed alone they are often meant for the system, e.g. for a screenshot or a window change.
  const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta']);
  // A longer gap between two frames means that the computer slept.
  const MAX_FRAME_GAP = 1;
  const TOUCH_HOLD_MS = 250;
  const TOUCH_SLOP = 10;

  function createSnowfall({
    surfaces = () => [],
    defaultOn = false,
    theme = 'auto',
    storageKey = 'snowfall',
    maxHeight = 48,
    ground = true,
    zIndex = 9999,
    onChange,
  } = {}) {
    const pilesKey = `${storageKey}:piles`;
    const groundKey = `${storageKey}:ground`;
    const darkQuery = matchMedia('(prefers-color-scheme: dark)');
    let session = null;

    function mount(flakesOnScreen) {
      const canvas = document.createElement('canvas');
      canvas.setAttribute('aria-hidden', 'true');
      Object.assign(canvas.style, {
        position: 'fixed',
        inset: '0',
        width: '100%',
        height: '100%',
        display: 'block',
        pointerEvents: 'none',
        zIndex: String(zIndex),
      });
      document.body.append(canvas);

      const abort = new AbortController();
      const { signal } = abort;
      const listen = (target, type, handler) =>
        target.addEventListener(type, handler, { passive: true, capture: true, signal });

      const ctx = canvas.getContext('2d');
      const world = new SnowWorld(canvas.clientWidth, canvas.clientHeight, { maxHeight, flakesOnScreen });
      if (ground) {
        const saved = readStorage('sessionStorage', groundKey);
        world.addGround(new GroundSurface(world.width, world.height, saved));
      }
      const tracker = trackSurfaces(world, surfaces, readStorage('sessionStorage', pilesKey), signal);
      const root = document.documentElement;

      let draw;
      let drawnTheme;
      let ratio = 0;
      let frame = 0;
      let lastTime = 0;
      let ownCursor = ''; // set by Snowfall, empty while the page's own cursor shows
      let pageCursor = '';
      let touch = null; // { x, y, timer, active }: a finger that waits for or has got hold of snow

      function applyTheme() {
        const systemTheme = darkQuery.matches ? 'dark' : 'light';
        const next = theme === 'auto' ? systemTheme : theme;
        if (next === drawnTheme) return;
        drawnTheme = next;
        draw = createPainter(ctx, next);
      }

      function fitCanvas() {
        const { clientWidth: width, clientHeight: height } = canvas;
        ratio = devicePixelRatio;
        const scale = Math.min(ratio, 2);
        canvas.width = Math.round(width * scale);
        canvas.height = Math.round(height * scale);
        ctx.setTransform(scale, 0, 0, scale, 0, 0);
        if (width !== world.width || height !== world.height) world.resize(width, height);
        draw(world);
      }

      function tick(now) {
        frame = requestAnimationFrame(tick);
        const elapsed = Math.min((now - lastTime) / 1000, MAX_FRAME_GAP);
        lastTime = now;
        if (elapsed <= 0) return;
        // Moving the window to another monitor changes the ratio without a resize.
        if (devicePixelRatio !== ratio) fitCanvas();
        tracker.update(now);
        world.ground?.passTime(elapsed);
        world.step(Math.min(elapsed, 0.05));
        draw(world);
      }

      function syncVisibility() {
        cancelAnimationFrame(frame);
        if (document.hidden) return;
        lastTime = performance.now();
        frame = requestAnimationFrame(tick);
      }

      function showCursor(cursor) {
        if (cursor === ownCursor) return;
        // The page can also change the cursor while ours shows.
        if (!ownCursor || root.style.cursor !== ownCursor) pageCursor = root.style.cursor;
        root.style.cursor = cursor || pageCursor;
        ownCursor = cursor;
      }

      function cancelTouch() {
        clearTimeout(touch?.timer);
        touch = null;
      }

      const noteActivity = () => world.ground?.disturb();

      function endPointer(event) {
        if (!event.isPrimary) return;
        if (touch && !touch.active) noteActivity(); // a tap
        cancelTouch();
        world.release();
        showCursor('');
        if (event.pointerType !== 'mouse') world.clearPointer();
      }

      function savePiles() {
        writeStorage('sessionStorage', pilesKey, tracker.serialize());
        if (ground) writeStorage('sessionStorage', groundKey, world.ground.serialize());
      }

      listen(window, 'pointermove', (event) => {
        if (!event.isPrimary) return;
        const { clientX: x, clientY: y } = event;
        if (event.pointerType === 'touch') {
          if (touch && !touch.active && Math.hypot(x - touch.x, y - touch.y) > TOUCH_SLOP) {
            cancelTouch();
            noteActivity();
          }
          world.movePointer(x, y, touch?.active === true);
          return;
        }
        // The button can be released outside the window without a pointerup.
        if (world.held && event.buttons === 0) world.release();
        if (!world.held && isWithin(elementPath(event), DIALOG)) {
          // Forgetting the pointer also keeps the way across the dialog from digging once the pointer leaves it.
          world.clearPointer();
          showCursor('');
          return;
        }
        world.movePointer(x, y, event.buttons === 0);
        if (!world.held) showCursor(world.ballAt(x, y) && !belongsToPage(event) ? 'grab' : '');
      });
      listen(window, 'pointerdown', (event) => {
        const { clientX: x, clientY: y } = event;
        if (!event.isPrimary || event.button !== 0) {
          noteActivity();
          return;
        }
        const reachable = world.ballAt(x, y) || (event.pointerType === 'touch' && world.touchesSnow(x, y));
        if (!reachable || belongsToPage(event)) {
          noteActivity();
          return;
        }
        if (event.pointerType !== 'touch') {
          if (world.grab(x, y)) showCursor('grabbing');
          return;
        }
        // A swipe that starts on the snow must stay a scroll gesture, so touch has to hold first.
        // After that the finger grabs a ball or, on the pile, acts like a hovering mouse.
        cancelTouch();
        touch = { x, y, active: false };
        touch.timer = setTimeout(() => {
          touch.active = true;
          if (!world.grab(x, y)) world.movePointer(x, y);
        }, TOUCH_HOLD_MS);
      });
      listen(window, 'keydown', (event) => {
        if (!MODIFIER_KEYS.has(event.key)) noteActivity();
      });
      listen(window, 'wheel', noteActivity);
      listen(window, 'pointerup', endPointer);
      listen(window, 'pointercancel', endPointer);
      listen(window, 'pointerout', (event) => {
        if (!event.relatedTarget && !world.held) world.clearPointer();
      });
      listen(window, 'blur', (event) => {
        // Capturing also delivers the blur of page elements, e.g. a button losing focus on this very press.
        if (event.target !== window) return;
        world.release();
        showCursor('');
      });
      listen(window, 'pagehide', savePiles);
      listen(window, 'beforeprint', () => (canvas.style.display = 'none'));
      listen(window, 'afterprint', () => (canvas.style.display = 'block'));
      listen(document, 'visibilitychange', syncVisibility);
      listen(darkQuery, 'change', applyTheme);

      const prevent = (type, applies) =>
        document.addEventListener(type, (event) => applies() && event.cancelable && event.preventDefault(), {
          capture: true,
          passive: false,
          signal,
        });
      prevent('selectstart', () => world.held);
      prevent('dragstart', () => world.held);
      prevent('touchmove', () => touch?.active);
      prevent('contextmenu', () => touch?.active);

      applyTheme();
      const resizeObserver = new ResizeObserver(fitCanvas);
      resizeObserver.observe(canvas);
      tracker.update(performance.now());
      fitCanvas();
      syncVisibility();

      return {
        applyTheme,
        savePiles,
        unmount() {
          cancelAnimationFrame(frame);
          cancelTouch();
          showCursor('');
          resizeObserver.disconnect();
          abort.abort();
          canvas.remove();
        },
      };
    }

    const instance = {
      get running() {
        return session !== null;
      },
      start() {
        if (session) return;
        session = mount(false);
        writeStorage('localStorage', storageKey, '1');
        onChange?.(true);
      },
      stop() {
        if (!session) return;
        session.unmount();
        session = null;
        writeStorage('localStorage', storageKey, '0');
        writeStorage('sessionStorage', pilesKey, '');
        writeStorage('sessionStorage', groundKey, '');
        onChange?.(false);
      },
      toggle() {
        if (session) instance.stop();
        else instance.start();
      },
      setTheme(next) {
        theme = next;
        session?.applyTheme();
      },
      destroy() {
        session?.savePiles();
        session?.unmount();
        session = null;
      },
    };

    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (startsByItself(readStorage('localStorage', storageKey), defaultOn, reducedMotion)) session = mount(true);

    return instance;
  }

  globalThis.Snowfall = { ...globalThis.Snowfall, createSnowfall, startsByItself };
})();
