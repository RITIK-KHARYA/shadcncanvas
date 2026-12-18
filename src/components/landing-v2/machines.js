const tau = 2 * Math.PI;
const clamp = (x) => Math.max(0, Math.min(1, x));
const fract = (x) => x - Math.floor(x);

function ease(a, b, x) {
  const k = clamp((x - a) / (b - a));
  return k * k * (3 - 2 * k);
}
const chars = "01+/*:=%<>#";
// A single sheet batches the repeated glyphs drawn on the machine surfaces.
const atlas = document.createElement("canvas");
atlas.width = 24 * chars.length;
atlas.height = 24 * 256;
const pen = atlas.getContext("2d");
pen.font = "bold 11.8px Consolas,monospace";
pen.textAlign = "center";
pen.textBaseline = "middle";
const strips = new Map();
let stripCount = 0;
function mark(ctx, x, y, r, color, id, alpha = 1) {
  if (alpha < 0.025 || r < 0.25) return;
  const size = r <= 1.75 ? 0 : Math.round(r * 4);
  let palette = strips.get(color);
  if (!palette) {
    palette = [];
    strips.set(color, palette);
  }
  if (palette[size] === undefined) {
    const row = stripCount++ * 24;
    palette[size] = row;
    for (let i = 0; i < chars.length; i++) {
      const center = 12 + i * 24;
      pen.fillStyle = color;
      if (size) {
        pen.beginPath();
        pen.arc(center, row + 12, size / 2, 0, tau);
        pen.fill();
        pen.fillStyle = "#101010";
      }
      pen.fillText(chars[i], center, row + 12.6);
    }
  }
  ctx.globalAlpha = clamp(alpha);
  ctx.drawImage(
    atlas,
    (Math.abs(id) % chars.length) * 24,
    palette[size],
    24,
    24,
    x - 6,
    y - 6,
    12,
    12,
  );
}

function backdrop(ctx, draw) {
  const key = ctx.canvas;
  if (!backgrounds.has(key)) {
    const layer = document.createElement("canvas");
    layer.width = 1224;
    layer.height = 1060;
    const layerCtx = layer.getContext("2d");
    layerCtx.setTransform(ctx.getTransform());
    draw(layerCtx);
    backgrounds.set(key, layer);
  }
  ctx.save();
  ctx.resetTransform();
  ctx.globalAlpha = 1;
  ctx.drawImage(backgrounds.get(key), 0, 0);
  ctx.restore();
}
const backgrounds = new WeakMap();

function line(ctx, x, y, X, Y, color, r = 2.65, alpha = 1, pitch = 6.3) {
  const steps = Math.max(1, Math.round(Math.hypot(X - x, Y - y) / pitch));
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    mark(ctx, x + (X - x) * u, y + (Y - y) * u, r, color, i, alpha);
  }
}
// World axes share a 30-degree projection. Every surface carries a local glyph grid.
const teal = ["#173c40", "#28646a", "#78c7bd"];
const ice = ["#286b65", "#46b5a3", "#b2ffdc"];
const violet = ["#372952", "#725498", "#ccaafa"];
const lilac = ["#5b3f88", "#aa83e7", "#f3daff"];
const amber = ["#874123", "#e08240", "#ffca77"];
const iron = ["#1e262b", "#34404a", "#728187"];
const origin = 306;
function project([x, y, z]) {
  return [origin + 0.866 * (x - y), 280 + 0.5 * (x + y) - z];
}
function rod(ctx, a, b, color, r = 2.4, alpha = 1) {
  line(ctx, ...project(a), ...project(b), color, r, alpha, 5.9);
}
function surface(ctx, a, b, c, d, color, solid) {
  const points = [a, b, c, d].map(project);
  ctx.globalAlpha = 1;
  ctx.fillStyle = "#060707";
  ctx.beginPath();
  for (const [x, y] of points) ctx.lineTo(x, y);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = color;
  ctx.globalAlpha = solid ? 0.18 : 0.08;
  ctx.fill();
  const rows = Math.max(
    1,
    Math.round(Math.hypot(...a.map((v, i) => v - d[i])) / 7),
  );
  for (let j = 0; j <= rows; j++) {
    const f = j / rows;
    const left = a.map((v, i) => v + (d[i] - v) * f);
    const right = b.map((v, i) => v + (c[i] - v) * f);
    const edge = j === 0 || j === rows;
    rod(
      ctx,
      left,
      right,
      color,
      edge ? 2.25 : solid ? 2 : 1.25,
      edge ? 1 : solid ? 0.83 : 0.59,
    );
  }
  rod(ctx, a, d, color, 2.05);
  rod(ctx, b, c, color, 2.05);
}
// Prisms with identical dimensions share the same raster, even when they move.
const prisms = new Map();
let cachedPixels = 0;
function box(ctx, x, y, z, w, depth, h, colors, solid = true) {
  if (
    !Number.isInteger(h) ||
    !Number.isInteger(w) ||
    !Number.isInteger(depth)
  ) {
    drawBox(ctx, x, y, z, w, depth, h, colors, solid);
    return;
  }
  const key = [w, depth, h, ...colors, solid].join("/");
  const left = Math.ceil(0.866 * depth) + 4;
  const top = h + 4;
  let tile = prisms.get(key);
  if (!tile) {
    const width = 2 * (left + Math.ceil(0.866 * w) + 4);
    const height = 2 * (top + Math.ceil((w + depth) * 0.5) + 4);
    if (cachedPixels + width * height > 6800000) {
      drawBox(ctx, x, y, z, w, depth, h, colors, solid);
      return;
    }
    tile = document.createElement("canvas");
    tile.width = width;
    tile.height = height;
    const local = tile.getContext("2d");
    local.setTransform(2, 0, 0, 2, 2 * (left - origin), 2 * (top - 280));
    drawBox(local, 0, 0, 0, w, depth, h, colors, solid);
    prisms.set(key, tile);
    cachedPixels += width * height;
  }
  const [px, py] = project([x, y, z]);
  ctx.globalAlpha = 1;
  ctx.drawImage(tile, px - left, py - top, tile.width / 2, tile.height / 2);
}
function drawBox(ctx, x, y, z, w, depth, h, colors, solid) {
  const a = [x, y, z + h],
    b = [x + w, y, z + h],
    c = [x + w, y + depth, z + h],
    d = [x, y + depth, z + h];
  surface(
    ctx,
    d,
    c,
    [x + w, y + depth, z],
    [x, y + depth, z],
    colors[1],
    solid,
  );
  surface(ctx, b, c, [x + w, y + depth, z], [x + w, y, z], colors[0], solid);
  surface(ctx, a, b, c, d, colors[2], solid);
}
const coral = ["#982f41", "#e35c55", "#ffafa0"];
const lemon = ["#ae7424", "#f1b638", "#fff2a0"];

const pink = ["#783a65", "#c968ad", "#ffb9d9"];
const mix = (a, b, f) => a + (b - a) * f;

// Draw a circular joint on the vertical face of a beam.
function hub(ctx, [x, y, z], radius, color) {
  for (let i = 0; i < 22; i++) {
    const a = (tau * i) / 22;
    mark(
      ctx,
      ...project([x + radius * Math.cos(a), y, z + radius * Math.sin(a)]),
      2.8,
      color,
      i,
    );
  }
  mark(ctx, ...project([x, y, z]), 4.2, color, 0);
}
function beam(ctx, a, b, width, palette) {
  const [x, y, z] = a,
    [X, Y, Z] = b;
  const angle = Math.atan2(Z - z, Math.hypot(X - x, Y - y));
  const dx = -width * Math.sin(angle),
    dz = width * Math.cos(angle);
  const edge = (p, k, v) => [p[0] + dx * k, p[1] + v, p[2] + dz * k];
  surface(
    ctx,
    edge(a, 1, -6),
    edge(b, 1, -6),
    edge(b, 1, 6),
    edge(a, 1, 6),
    palette[2],
    true,
  );
  surface(
    ctx,
    edge(a, 1, 6),
    edge(b, 1, 6),
    edge(b, -1, 6),
    edge(a, -1, 6),
    palette[1],
    true,
  );
}
export function sorting(ctx, t) {
  ctx.translate(21, 39);
  ctx.scale(0.93, 0.93);
  const time = (t + 3.02) % 10,
    cycle = Math.floor(time / 5),
    p = time % 5;
  const colors = [coral, lemon],
    chosen = colors[cycle];
  const pick = ease(0.62, 1.18, p),
    raise = ease(1.2, 1.95, p);
  const swing = ease(1.83, 3.05, p),
    lower = ease(3, 3.58, p);
  const home = ease(3.86, 5, p),
    held = p >= 1.16 && p < 3.58;
  const targetY = cycle === 0 ? -80 : 65;
  const x = mix(-30, 124, swing * (1 - home));
  const y = mix(64, targetY, swing * (1 - home));
  const z =
    103 - 92 * pick + 112 * raise - 108 * lower + 88 * ease(3.6, 4.16, p);
  backdrop(ctx, (ctx) => {
    box(ctx, -190, -132, -86, 390, 266, 17, iron, false);
    // The rear pedestal and both open bins sit below the swing path.
    box(ctx, -111, -108, -69, 95, 87, 24, iron);
    box(ctx, -95, -94, -45, 63, 59, 86, teal);
    box(ctx, -102, -100, 41, 77, 71, 14, ice);
  });
  for (let i = 0; i < 2; i++) {
    const by = i === 0 ? -80 : 65,
      c = colors[i];
    box(ctx, 70, by - 51, -66, 108, 102, 10, iron);
    box(ctx, 70, by - 51, -56, 108, 7, 40, c, false);
    box(ctx, 70, by - 51, -56, 7, 102, 40, c, false);
    const drop = (p - 3.58 + 5 * (cycle - i) + 10) % 10;
    const height = -56 + 36 * (1 - ease(0, 0.42, drop));
    if (drop < 9.3)
      box(
        ctx,
        104,
        by - 20,
        height,
        40,
        40,
        35 * (1 - ease(7.6, 9.3, drop)),
        c,
      );
    box(ctx, 171, by - 51, -56, 7, 102, 40, c, false);
    box(ctx, 70, by + 44, -56, 108, 7, 40, c, false);
  }
  for (const bx of [-213, -40]) box(ctx, bx, 35, -69, 20, 57, 26, teal);
  box(ctx, -225, 22, -43, 230, 84, 18, iron);
  const advance = ease(0, 0.68, p);
  for (let n = 0; n < 12; n++) {
    const a = -223 + ((n * 19 + 95 * advance) % 228);
    rod(ctx, [a, 26, -24], [a, 102, -24], teal[2], 2);
  }
  for (let i = 0; i < 3; i++) {
    if (i === 0 && p >= 1.16) continue;
    const bx = -30 - (i + 1 - advance) * 95;
    const width = Math.min(40, bx + 245);
    if (width > 0)
      box(
        ctx,
        bx + 20 - width,
        44,
        -24,
        width,
        40,
        35,
        colors[(cycle + i) % 2],
      );
  }
  const shoulder = [-63, -65, 56],
    elbow = [-147 + 125 * swing * (1 - home), -44, 143 + z * 0.21];
  const wrist = [x, y, z + 24];
  beam(ctx, shoulder, elbow, 15, amber);
  beam(ctx, elbow, wrist, 12, amber);
  for (const joint of [shoulder, elbow, wrist])
    hub(ctx, [joint[0], joint[1] + 9, joint[2]], 14, "#ffe4a4");
  if (held) box(ctx, x - 20, y - 20, z - 35, 40, 40, 35, chosen);
  box(ctx, x - 27, y - 10, z + 3, 54, 20, 12, iron);
  for (const side of [-1, 1]) {
    const jaw = 31 - 8 * ease(0.98, 1.16, p) * (1 - ease(3.51, 3.66, p));
    box(ctx, x + side * jaw - 3, y - 10, z - 15, 6, 20, 24, ice);
  }
}

function frame(ctx, scale, height) {
  ctx.translate(306, height);
  ctx.scale(scale, scale);
  ctx.translate(-306, -280);
}

const brass = ["#784628", "#c0813c", "#ffd484"];
const steel = ["#2b4256", "#53799a", "#aed9e6"];

function pin(ctx, pos, size, color) {
  const [x, y] = project(pos);
  for (let i = 0; i < 10; i++) {
    const a = (tau * i) / 10;
    mark(ctx, x + size * Math.cos(a), y + size * Math.sin(a), 2.15, color, i);
  }
  mark(ctx, x, y, 2.6, "#ffebc9", 2);
}
function circle(ctx, x, y, z, r, color, angle = 0, spokes = 0) {
  const count = Math.ceil((tau * r) / 5.8);
  for (let i = 0; i < count; i++) {
    const a = angle + (i * tau) / count;
    mark(
      ctx,
      ...project([x + r * Math.cos(a), y, z + r * Math.sin(a)]),
      2.7,
      color,
      i,
    );
  }
  for (let i = 0; i < spokes; i++) {
    const a = angle + (i * tau) / spokes;
    rod(
      ctx,
      [x, y, z],
      [x + r * Math.cos(a), y, z + r * Math.sin(a)],
      color,
      2.35,
    );
  }
}
// The feeder drums and take-up reel share a feed rate. Moving highlights
// follow the yarn from the three spools to the mouth of the guide.
const fibers = ["#ff8568", "#ffd279", "#77e9d3"];
function spool(ctx, x, y, z, r, width, phase, inks) {
  const end = y + width / 2;
  circle(ctx, x, y - width / 2, z, r + 7, brass[2], phase, 5);
  for (let n = 0; n < 32; n++) {
    const a = (n * tau) / 32 + phase;
    if (Math.cos(a) + Math.sin(a) < -0.18) continue;
    const dx = r * Math.cos(a),
      dz = r * Math.sin(a);
    for (let j = 0; j <= width; j += 6) {
      const color = inks[Math.floor(j / 6) % inks.length];
      mark(
        ctx,
        ...project([x + dx, end - j, z + dz]),
        2.75,
        color,
        n + j,
        0.66 + 0.32 * Math.sin(a + 0.64),
      );
    }
  }
  for (const rim of [r + 7, r + 2])
    circle(ctx, x, end, z, rim, brass[2], phase, 5);
  const index = [
    x + (r + 5) * Math.cos(phase),
    end + 1,
    z + (r + 5) * Math.sin(phase),
  ];
  rod(ctx, [x, end + 1, z], index, inks[0], 3.5);
  mark(ctx, ...project(index), 4.5, "#fff6c5", 0);
  pin(ctx, [x, end + 2, z], 7, "#fff1c6");
}
export function convergence(ctx, t) {
  frame(ctx, 0.9, 280);
  const turn = (t * tau) / 2.75;
  backdrop(ctx, (layer) => {
    box(layer, -195, -145, -94, 394, 290, 19, iron, false);
    for (const y of [-101, 0, 101]) {
      box(layer, -164, y - 33, -75, 47, 66, 76, teal, false);
      box(layer, -174, y - 38, 1, 67, 76, 10, teal);
    }
    box(layer, -18, -32, -75, 40, 64, 124, steel, false);
    box(layer, 115, -52, -75, 66, 104, 110, teal);
    for (const y of [-49, 49]) box(layer, 126, y - 5, 34, 44, 10, 24, brass);
  });
  for (let i = 0; i < 3; i++) {
    const y = (i - 1) * 101,
      color = fibers[i];
    spool(ctx, -141, y, 50, 31, 43, -turn, [color]);
    const a = turn + (i * tau) / 3;
    const target = [-5, 17 * Math.cos(a), 80 + 17 * Math.sin(a)];
    for (let n = 0; n < 30; n++) {
      const u = fract(n / 30 + (t * 8) / 11);
      const pos = [
        mix(-141, -5, u),
        mix(y, target[1], u),
        mix(81, target[2], u) - 9 * Math.sin(u * Math.PI),
      ];
      mark(ctx, ...project(pos), 2.85, n % 10 === 0 ? "#fff9d8" : color, n);
    }
  }
  for (const x of [-6, 9]) {
    for (let n = 0; n < 38; n++) {
      const a = turn + (n * tau) / 38;
      mark(
        ctx,
        ...project([x, 34 * Math.cos(a), 80 + 34 * Math.sin(a)]),
        3.1,
        n % 5 ? "#7cabb0" : "#fceab5",
        n,
      );
    }
  }
  for (let n = 0; n < 36; n++) {
    const u = n / 35;
    for (let i = 0; i < 3; i++) {
      const a = turn + (i * tau) / 3 - u * tau * 2;
      const r = 6 + 11 * (1 - ease(0, 0.22, u));
      const pos = [9 + 139 * u, r * Math.cos(a), 80 + 20 * u + r * Math.sin(a)];
      mark(
        ctx,
        ...project(pos),
        3.05,
        fibers[i],
        i + n,
        0.78 + 0.22 * Math.sin(a),
      );
    }
  }
  spool(ctx, 148, 0, 49, 51, 78, -turn / 2, fibers);
}

// Trace a JSX symbol at uniform speed. Lift the pens between strokes.
const path = [];
for (const stroke of [
  [
    [-39, -39],
    [-79, 0],
    [-39, 39],
  ],
  [
    [-19, 65],
    [19, -65],
  ],
  [
    [39, -39],
    [79, 0],
    [39, 39],
  ],
]) {
  if (path.length) {
    const [x, y] = path[path.length - 1];
    const [u, v] = stroke[0];
    for (let n = 1; n < 10; n++) {
      const f = n / 10;
      path.push([mix(x, u, f), mix(y, v, f), Math.sin(Math.PI * f) * 18]);
    }
  }
  for (let i = 1; i < stroke.length; i++) {
    const [x, y] = stroke[i - 1],
      [u, v] = stroke[i];
    const steps = Math.ceil(Math.hypot(u - x, v - y) / 4);
    for (let n = 0; n <= steps; n++)
      path.push([mix(x, u, n / steps), mix(y, v, n / steps)]);
  }
}
export function replication(ctx, t) {
  ctx.translate(24, 21);
  ctx.scale(0.92, 0.92);
  const p = (t + 5.48) % 11;
  const progress = ease(0.55, 7.55, p);
  const index = progress * (path.length - 1),
    k = Math.floor(index);
  const a = path[k],
    b = path[Math.min(k + 1, path.length - 1)];
  const home = ease(8.5, 10.8, p);
  const x = mix(mix(a[0], b[0], index - k), path[0][0], home),
    y = mix(mix(a[1], b[1], index - k), path[0][1], home);
  const lift =
    mix(a[2] || 0, b[2] || 0, index - k) +
    36 * (1 - ease(0, 0.55, p) + ease(7.6, 8.4, p));
  box(ctx, -216, -123, -72, 432, 246, 23, iron, false);
  for (const side of [-1, 1]) {
    const cx = side * 104;
    box(ctx, cx - 95, -98, -49, 190, 196, 15, violet, false);
    box(
      ctx,
      cx - 88,
      -90,
      -34,
      176,
      180,
      6,
      ["#181622", "#2a2039", "#463452"],
      false,
    );
    for (let n = 0; n < path.length; n++) {
      if (path[n][2]) continue;
      const [u, v] = path[n],
        original = side === -1;
      const ink = original
        ? 1
        : clamp(index - n + 1) * ease(0.55, 0.8, p) * (1 - ease(9.3, 10.85, p));
      const color = original
        ? n <= index && p < 9.4
          ? "#ffdeef"
          : "#b481cb"
        : "#ff87af";
      mark(ctx, ...project([cx + u, v, -26]), 2.55 * ink, color, n, ink);
      mark(
        ctx,
        ...project([cx + u * 0.92, v * 0.92, -26]),
        2.1 * ink,
        color,
        n,
        ink * 0.77,
      );
    }
  }
  for (const rail of [-205, 205]) {
    rod(ctx, [rail, -113, -29], [rail, 113, -29], lilac[2], 3.1);
    box(ctx, rail - 9, y - 12, -44, 18, 24, 119, violet);
  }
  box(ctx, -214, y - 7, 72, 428, 14, 14, violet);
  box(ctx, x - 112, y - 6, 90, 224, 12, 11, pink);
  for (const side of [-1, 1]) {
    const px = x + side * 104;
    box(ctx, px - 13, y - 13, 66, 26, 26, 33, pink);
    box(ctx, px - 6, y - 6, -12 + lift, 12, 12, 84, side === 1 ? pink : lilac);
    rod(ctx, [px, y, -12 + lift], [px, y, -26 + lift], "#fff5cd", 3.6);
  }
}
