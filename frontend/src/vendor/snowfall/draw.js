(() => {
  'use strict';

  // Cream-white snow disappears on light pages, so the light palette adds an outline and grey-blue flakes.
  const PALETTES = {
    light: {
      snow: [252, 252, 250],
      shade: [226, 231, 238],
      flake: 'rgb(128, 148, 178)',
      outline: 'rgba(92, 112, 142, 0.4)',
      halo: 'rgba(70, 92, 126, 0.09)',
    },
    dark: {
      snow: [234, 234, 231],
      shade: [220, 221, 222],
      flake: 'rgb(226, 226, 222)',
      outline: null,
      halo: null,
    },
  };
  const TWIG = '#4b4a46';
  const COAL = '#2b2b29';
  const CARROT = '#dd7750';

  const TILE_WIDTH = 480;
  const TILE_HEIGHT = 256;
  const TILE_BASE = 224; // tile row that lies on the element's top edge
  const BAND = 240;

  // The ground can fill the screen, so its tile also repeats downwards without a seam.
  const GROUND_WIDTH = 1080;
  const GROUND_HEIGHT = 720;
  const GROUND_BAND = 360;

  /** `shadingAt` returns 0 for plain snow up to 1 for full shade. */
  function paintTile(width, height, { snow, shade }, shadingAt) {
    const tile = document.createElement('canvas');
    tile.width = width;
    tile.height = height;
    const ctx = tile.getContext('2d');
    const image = ctx.createImageData(width, height);
    // The tiles are painted on every page load, so the pixels are written as whole numbers from a color table.
    const colors = new Uint32Array(256);
    const bytes = new Uint8ClampedArray(colors.buffer);
    colors.forEach((_, i) => {
      bytes.set([...snow.map((from, c) => from + ((shade[c] - from) * i) / 255), 255], i * 4);
    });
    const pixels = new Uint32Array(image.data.buffer);
    for (let y = 0, i = 0; y < height; y++) {
      for (let x = 0; x < width; x++) pixels[i++] = colors[Math.floor(shadingAt(x, y) * 255)];
    }
    ctx.putImageData(image, 0, 0);
    return tile;
  }

  const FALLOFF = Float32Array.from({ length: 256 }, (_, i) => 0.9 * (1 - i / 256) ** 1.4);

  /** Bands with a grainy edge from light to shade that slowly gets lighter again. */
  function bandShading(across, band) {
    const turns = (across + (Math.random() - 0.5) * 14) / band;
    const shading = FALLOFF[Math.floor((turns - Math.floor(turns)) * 256)];
    const grain = (Math.random() - 0.5) * 0.55 * Math.min(1, shading * 3);
    return Math.min(1, Math.max(0, shading + grain));
  }

  const snowTile = (palette) =>
    paintTile(TILE_WIDTH, TILE_HEIGHT, palette, (x, y) =>
      bandShading(x - (y - TILE_BASE) * 1.3 - 14 * Math.sin(y / 17), BAND),
    );

  // The bends are strong enough to close some edges to drifts instead of parallel stripes.
  function groundBend(x, y) {
    const u = (x / GROUND_WIDTH) * Math.PI * 2;
    const v = (y / GROUND_HEIGHT) * Math.PI * 2;
    return (
      120 * Math.sin(u + v) + 85 * Math.sin(u - 2 * v + 1) + 60 * Math.sin(2 * u + v + 4) + 24 * Math.sin(3 * u - 2 * v)
    );
  }

  function groundTile(palette) {
    const columns = GROUND_WIDTH / 2;
    const bends = Float32Array.from({ length: columns * (GROUND_HEIGHT / 2) }, (_, i) =>
      groundBend((i % columns) * 2, Math.floor(i / columns) * 2),
    );
    return paintTile(GROUND_WIDTH, GROUND_HEIGHT, palette, (x, y) =>
      bandShading(x + bends[(y >> 1) * columns + (x >> 1)], GROUND_BAND),
    );
  }

  const grainTile = (palette) => paintTile(64, 64, palette, () => 0.45 + Math.random() * 0.55);

  function createPainter(ctx, theme) {
    const palette = PALETTES[theme];
    const snowPattern = ctx.createPattern(snowTile(palette), 'repeat');
    const grainPattern = ctx.createPattern(grainTile(palette), 'repeat');
    let groundPattern; // painted when first needed, because the tile is large
    const paths = new WeakMap(); // pile -> its last outline
    const ballColor = `rgb(${palette.snow})`;

    // The halo goes below the fill, so only its outer half shows.
    function fillSnow(path, style) {
      if (palette.halo) {
        ctx.strokeStyle = palette.halo;
        ctx.lineWidth = 6;
        ctx.stroke(path);
      }
      ctx.fillStyle = style;
      ctx.fill(path);
      if (palette.outline) {
        ctx.strokeStyle = palette.outline;
        ctx.lineWidth = 1;
        ctx.stroke(path);
      }
    }

    function drawSpeck({ x, y, r, phase }) {
      ctx.beginPath();
      ctx.ellipse(x, y, r * 1.15, r * 0.8, phase, 0, Math.PI * 2);
      ctx.fill();
    }

    function drawFlakes(world) {
      const { height, ground } = world;
      ctx.fillStyle = palette.flake;
      for (const flake of world.flakes) {
        const fadeOut = ground ? 1 : (height - flake.y) / (height * 0.3);
        const fade = Math.min(flake.y / (height * 0.2), fadeOut, 1);
        if (fade <= 0) continue;
        ctx.globalAlpha = fade * (0.55 + 0.28 * flake.r);
        drawSpeck(flake);
      }
      ctx.globalAlpha = 1;
    }

    function drawCrumbs(crumbs) {
      ctx.fillStyle = palette.outline ? palette.flake : ballColor;
      for (const crumb of crumbs) {
        ctx.globalAlpha = Math.min(1, crumb.life * 2.5);
        drawSpeck(crumb);
      }
      ctx.globalAlpha = 1;
    }

    function pilePath({ pile, left, top }) {
      const xs = [];
      for (let x = 0; x < pile.width; x += Math.min(x, pile.width - x) < 44 ? 1 : 4) xs.push(x);
      xs.push(pile.width);
      const path = new Path2D();
      path.moveTo(left, top);
      for (const x of xs) path.lineTo(left + x, top - pile.heightAt(x));
      for (const x of xs.reverse()) {
        const toEnd = Math.min(5, x, pile.width - x);
        const wave = 3 + 1.6 * Math.sin(x / 31 + pile.seed) + 1.1 * Math.sin(x / 13.7 + pile.seed);
        const cover = Math.min(1, pile.heightAt(x) / 6);
        path.lineTo(left + x, top + wave * cover * Math.sqrt(1 - (1 - toEnd / 5) ** 2));
      }
      path.closePath();
      return path;
    }

    function groundPath({ pile, left, top }) {
      const path = new Path2D();
      const base = top + 10; // keeps the outline of the lower edge out of sight
      const step = pile.width / (pile.heights.length - 1);
      path.moveTo(left, base);
      pile.heights.forEach((h, i) => path.lineTo(left + i * step, top - h));
      path.lineTo(left + pile.width, base);
      path.closePath();
      return path;
    }

    function cachedPath(surface, build) {
      const { pile, left, top } = surface;
      let entry = paths.get(pile);
      if (entry?.version !== pile.version || entry.left !== left || entry.top !== top) {
        entry = { path: build(surface), version: pile.version, left, top };
        paths.set(pile, entry);
      }
      return entry.path;
    }

    function drawGround(ground) {
      if (ground.pile.peakAround(ground.width / 2, ground.width / 2) < 0.4) return;
      groundPattern ??= ctx.createPattern(groundTile(palette), 'repeat');
      const shift = ground.shift % GROUND_HEIGHT;
      groundPattern.setTransform(new DOMMatrix().translate(ground.left, ground.top + shift));
      fillSnow(cachedPath(ground, groundPath), groundPattern);
    }

    function drawPile(surface) {
      if (surface.pile.peakAround(surface.width / 2, surface.width / 2) < 0.4) return;
      snowPattern.setTransform(new DOMMatrix().translate(surface.left, surface.top - TILE_BASE));
      fillSnow(cachedPath(surface, pilePath), snowPattern);
    }

    function drawBall({ x, y, radius, angle }) {
      const path = new Path2D();
      for (let i = 0; i < 40; i++) {
        const a = (i / 40) * Math.PI * 2;
        const r = radius * (1 + 0.018 * Math.sin(2 * (a - angle) + 1) + 0.014 * Math.sin(3 * (a - angle)));
        path.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
      }
      path.closePath();
      fillSnow(path, ballColor);

      ctx.save();
      ctx.clip(path);
      grainPattern.setTransform(new DOMMatrix().translate(x, y).rotate((angle * 180) / Math.PI));
      ctx.fillStyle = grainPattern;
      ctx.beginPath();
      ctx.rect(x - radius * 1.2, y - radius * 1.2, radius * 2.4, radius * 2.4);
      ctx.arc(x - radius * 0.3, y - radius * 0.28, radius * 1.08, 0, Math.PI * 2);
      ctx.fill('evenodd');
      ctx.restore();
    }

    function drawArms({ x, y, radius: r }) {
      ctx.strokeStyle = TWIG;
      ctx.lineCap = 'round';
      ctx.lineWidth = Math.max(1.4, r * 0.1);
      ctx.beginPath();
      for (const side of [-1, 1]) {
        const at = (dx, dy) => [x + side * r * dx, y + r * dy];
        ctx.moveTo(...at(0.82, -0.12));
        ctx.lineTo(...at(1.42, -0.52));
        ctx.moveTo(...at(1.2, -0.37));
        ctx.lineTo(...at(1.2, -0.75));
        ctx.moveTo(...at(1.28, -0.42));
        ctx.lineTo(...at(1.58, -0.42));
      }
      ctx.stroke();
    }

    function drawFace({ x, y, radius: r, gaze }) {
      const faceX = x + gaze.x * r * 0.42;
      const faceY = y + gaze.y * r * 0.34;
      ctx.fillStyle = COAL;
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.arc(faceX + side * r * 0.31 * (1 - 0.2 * Math.abs(gaze.x)), faceY - r * 0.16, Math.max(1.2, r * 0.095), 0, 7);
        ctx.fill();
      }
      const direction = Math.atan2(gaze.y * 0.8 + 0.08, gaze.x);
      const length = r * (0.2 + 0.55 * Math.min(1, Math.hypot(gaze.x, gaze.y)));
      const half = r * 0.1;
      ctx.save();
      ctx.translate(faceX, faceY + r * 0.14);
      ctx.rotate(direction);
      ctx.fillStyle = CARROT;
      ctx.beginPath();
      ctx.arc(0, 0, half, Math.PI / 2, -Math.PI / 2);
      ctx.quadraticCurveTo(length * 0.7, -half, length, 0);
      ctx.quadraticCurveTo(length * 0.7, half, 0, half);
      ctx.fill();
      ctx.restore();
    }

    function drawFigure(ball) {
      if (ball.surface?.active === false || ball.radius < 2) return;
      if (ball.head) drawArms(ball);
      drawBall(ball);
      if (!ball.head) return;
      drawBall(ball.head);
      drawFace(ball.head);
    }

    return function draw(world) {
      ctx.clearRect(0, 0, world.width, world.height);
      drawFlakes(world);
      // Lying balls go behind the pile, so they look sunk in.
      const { ground, surfaces, balls } = world;
      balls.filter((ball) => ball.surface && ball.surface !== ground).forEach(drawFigure);
      for (const surface of surfaces) if (surface.active && surface !== ground) drawPile(surface);
      // High ground snow buries the elements and their piles.
      balls.filter((ball) => ball.surface && ball.surface === ground).forEach(drawFigure);
      if (ground) drawGround(ground);
      world.balls.filter((ball) => !ball.surface).forEach(drawFigure);
      drawCrumbs(world.crumbs);
    };
  }

  globalThis.Snowfall = { ...globalThis.Snowfall, createPainter };
})();
