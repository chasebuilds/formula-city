// Pure layout helpers (no DOM), so they can be unit tested.

export const rectsOverlap = (a, b, pad = 2) =>
  a.x < b.x + b.w + pad && a.x + a.w + pad > b.x && a.y < b.y + b.h + pad && a.y + a.h + pad > b.y;

// Keep items in the given order, skipping any whose rect overlaps one already kept.
export function cullLabels(items, pad = 2) {
  const kept = [];
  for (const it of items) if (!kept.some((k) => rectsOverlap(k, it, pad))) kept.push(it);
  return kept;
}

// Choose which cells get a label.
// cells: [{addr,col,row,kind,height,depth}], hot: {sel, hover}, links: addr -> Set of direct neighbours
// Returns [{addr, priority}] sorted by priority, then front-to-back (larger depth first).
export function pickLabels({ cells, sel = null, hover = null, neighbours = () => [], topN = 8 }) {
  const pri = new Map();
  const bump = (a, p) => { if (!pri.has(a) || pri.get(a) > p) pri.set(a, p); };
  if (sel) { bump(sel, 0); for (const n of neighbours(sel)) bump(n, 1); }
  if (hover) { bump(hover, 0); if (!sel) for (const n of neighbours(hover)) bump(n, 1); }
  if (!sel) {
    const minCol = Math.min(...cells.map((c) => c.col)), minRow = Math.min(...cells.map((c) => c.row));
    for (const c of cells) if (c.kind === 'text' && (c.col === minCol || c.row === minRow)) bump(c.addr, 3);
    const tall = cells.filter((c) => c.kind !== 'text').sort((a, b) => b.height - a.height).slice(0, topN);
    for (const c of tall) bump(c.addr, 2);
  }
  const byAddr = new Map(cells.map((c) => [c.addr, c]));
  return [...pri].filter(([a]) => byAddr.has(a))
    .map(([addr, priority]) => ({ addr, priority, depth: byAddr.get(addr).depth }))
    .sort((a, b) => a.priority - b.priority || b.depth - a.depth);
}

// Camera that fits `bounds` (world px) into the viewport minus insets, filling `fillW` of the width.
export function fitCamera({ bounds, W, H, insets, fillW = 0.92, minZ = 0.15, maxZ = 2.2 }) {
  const bw = Math.max(1, bounds.maxX - bounds.minX), bh = Math.max(1, bounds.maxY - bounds.minY);
  const availW = Math.max(60, W - insets.l - insets.r), availH = Math.max(60, H - insets.t - insets.b);
  const z = Math.min(Math.max(minZ, Math.min((availW * fillW) / bw, availH / bh)), maxZ);
  const wx = (bounds.minX + bounds.maxX) / 2, wy = (bounds.minY + bounds.maxY) / 2;
  const ax = insets.l + availW / 2, ay = insets.t + availH / 2;
  return { z, x: wx - (ax - W / 2) / z, y: wy - (ay - H / 2) / z };
}

// ---- projection ----------------------------------------------------------
export const TILE_W = 64;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Isometric-style projection. `tilt` is tile height / tile width (0.5 is classic isometric).
export const project = (col, row, tilt = 0.5) => ({ x: ((col - row) * TILE_W) / 2, y: ((col + row) * TILE_W * tilt) / 2 });

// Swapping column and row only mirrors a rectangle's 2:1 silhouette, so portrait screens instead
// get a steeper camera: a larger tilt makes the city taller and narrower on screen.
export function pickTilt({ W, H, insets, min = 0.5, max = 1.2 }) {
  if (H <= W) return min;
  const aw = Math.max(60, W - insets.l - insets.r), ah = Math.max(60, H - insets.t - insets.b);
  return clamp((ah / aw) * 0.8, min, max);
}

// Taller cameras look down more steeply, so vertical edges shorten a little.
export const heightScale = (tilt) => 1 - 0.15 * clamp((tilt - 0.5) / 0.7, 0, 1);

// Bounding box of the buildings only (not the empty platform). cells: [{col,row,h}]
export function cityBounds(cells, { tilt = 0.5, hs = 0.325, vs = 1, pad = 22 } = {}) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const c of cells) {
    const p = project(c.col, c.row, tilt);
    minX = Math.min(minX, p.x - hs * TILE_W); maxX = Math.max(maxX, p.x + hs * TILE_W);
    minY = Math.min(minY, p.y - hs * TILE_W * tilt - c.h * vs - pad); maxY = Math.max(maxY, p.y + hs * TILE_W * tilt + 4);
  }
  if (!cells.length) return { minX: -100, maxX: 100, minY: -60, maxY: 60 };
  return { minX, maxX, minY, maxY };
}
