// Isometric night-city renderer on a single 2D canvas. No dependencies.
import { cullLabels, pickLabels, fitCamera, pickTilt, heightScale, cityBounds } from './layout.js';

const TW = 64;          // tile width in world px
let TH = 32;           // tile height in world px (TW * tilt)
let VS = 1;            // vertical scale of building heights for the current tilt
const HS = 0.325;        // half footprint of a building, in tiles
const MAX_PARTICLES = 260;
const MAX_SMOKE = 70;
const MAX_BURST = 240;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeOutCubic = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
const mix = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${clamp(a, 0, 1).toFixed(3)})`;
const hsla = (h, s, l, a = 1) => `hsla(${h.toFixed(0)},${s.toFixed(0)}%,${clamp(l, 0, 100).toFixed(1)}%,${a})`;

function hash32(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const THEMES = {
  night: {
    name: 'night', skyTop: '#0b1026', skyBot: '#1a1446', glow: [124, 92, 255, 0.24], starA: 0.85,
    platTop: [150, 130, 255, 0.075], platEdge: [167, 139, 250, 0.40], platSide: [22, 16, 66, 0.85],
    grid: [167, 139, 250, 0.11], label: [226, 232, 255], outline: [8, 6, 28, 0.75],
    pipe: [94, 234, 212], blend: 'lighter', pipeA: 1,
    err: [244, 63, 94], up: [103, 232, 249], down: [251, 191, 36], win: [253, 230, 138],
    sat: 62, light: { top: 70, left: 44, right: 29 }, hues: { number: 252, formula: 176, text: 292, bool: 210 },
    faceA: 0.9,
  },
  dawn: {
    name: 'dawn', skyTop: '#ffdccb', skyBot: '#cbbcff', glow: [255, 160, 140, 0.38], starA: 0,
    platTop: [255, 255, 255, 0.28], platEdge: [120, 90, 190, 0.45], platSide: [150, 125, 205, 0.8],
    grid: [100, 70, 170, 0.14], label: [58, 44, 110], outline: [255, 245, 240, 0.8],
    pipe: [13, 148, 136], blend: 'source-over', pipeA: 1.5,
    err: [225, 29, 72], up: [8, 145, 178], down: [217, 119, 6], win: [255, 255, 255],
    sat: 70, light: { top: 89, left: 78, right: 66 }, hues: { number: 248, formula: 170, text: 318, bool: 200 },
    faceA: 0.95,
  },
};

function heightOf(cell) {
  if (cell.error) return cell.origin ? 40 : 32;
  if (cell.kind === 'text') return 5;
  const v = cell.value;
  if (typeof v === 'number') return clamp(10 * (1 + Math.log10(1 + Math.abs(v))), 9, 84);
  if (typeof v === 'boolean') return 22;
  if (typeof v === 'string') return 5;
  return 16;
}

export function compact(v) {
  if (typeof v !== 'number') return String(v);
  const a = Math.abs(v);
  if (a >= 1e9) return (v / 1e9).toFixed(1).replace(/\.0$/, '') + 'B';
  if (a >= 1e6) return (v / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
  if (a >= 1e4) return (v / 1e3).toFixed(1).replace(/\.0$/, '') + 'k';
  if (Number.isInteger(v)) return String(v);
  return String(Number(v.toFixed(2)));
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.theme = THEMES.night;
    this.motion = true;
    this.insets = { t: 96, r: 24, b: 56, l: 24 };
    this.W = 0; this.H = 0; this.dpr = 1;
    this.cam = { x: 0, y: 0, z: 1 };
    this.camT = { x: 0, y: 0, z: 1 };
    this.userMoved = false;
    this.graph = null;
    this.buildings = new Map();
    this.pipes = new Map();
    this.list = [];
    this.smoke = [];
    this.burstP = [];
    this.rings = [];
    this.time = 0;
    this.last = 0;
    this.sel = null; this.hover = null; this.focus = null;
    this.trace = null;
    this.plat = { c1: 0, r1: 0, c2: 5, r2: 5 };
    this.platT = { ...this.plat };
    this.bounds = null;
    this.tilt = 0.5;
    this.dx = 0; this.dy = 0; this.dr = 0;
    this.coach = null; this.coachText = '';
    this.touchLabels = false;
    this.stars = Array.from({ length: 150 }, (_, i) => {
      const r = rng(i * 7919 + 13);
      return { x: r(), y: Math.pow(r(), 1.5) * 0.85, s: 0.4 + r() * 1.1, ph: r() * 6.28, sp: 0.3 + r() * 0.9, big: r() > 0.94 };
    });
    this.raf = 0;
    this.frames = 0;
    this.rect = { left: 0, top: 0 };
    this.resize = this.resize.bind(this);
    this.frame = this.frame.bind(this);
    this.resize();
  }

  // ---- setup -----------------------------------------------------------
  setTheme(name) { this.theme = THEMES[name] || THEMES.night; this.makeBg(); for (const b of this.buildings.values()) b.win = null; this.retint(); }
  setMotion(on) { this.motion = on; }
  setInsets(i, instant = false) { this.insets = { ...this.insets, ...i }; if (!this.userMoved) this.fit(instant); }

  retint() {
    for (const b of this.buildings.values()) {
      const c = b.cell;
      b.hue = this.theme.hues[c.error ? 'number' : c.kind === 'formula' ? (typeof c.value === 'boolean' ? 'bool' : 'formula') : c.kind] ?? 252;
    }
  }

  resize() {
    const c = this.canvas;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.W = c.clientWidth || window.innerWidth;
    this.H = c.clientHeight || window.innerHeight;
    c.width = Math.round(this.W * this.dpr);
    c.height = Math.round(this.H * this.dpr);
    const r = c.getBoundingClientRect();
    this.rect = { left: r.left, top: r.top };
    this.makeBg();
    if (this.graph) { this.applyTilt(); this.computeBounds(); }
    if (!this.userMoved) this.fit(true);
  }

  makeBg() {
    const g = this.ctx.createLinearGradient(0, 0, 0, this.H);
    g.addColorStop(0, this.theme.skyTop);
    g.addColorStop(1, this.theme.skyBot);
    this.bg = g;
  }

  start() {
    if (this.raf) return;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }
  stop() { cancelAnimationFrame(this.raf); this.raf = 0; }

  applyTilt() {
    const t = pickTilt({ W: this.W, H: this.H, insets: this.insets });
    if (Math.abs(t - this.tilt) < 1e-6) return;
    this.tilt = t; TH = TW * t; VS = heightScale(t);
    this.smoke.length = 0;
  }

  setCoach(addr, text = '') { this.coach = addr; this.coachText = text; }

  // Move the camera so a building sits in the middle of the free area (above the bottom sheet on phones).
  focusOn(addr, minZ = 1) {
    const b = this.buildings.get(addr);
    if (!b) return;
    this.userMoved = true;
    const i = this.insets;
    const aw = this.W - i.l - i.r, ah = this.H - i.t - i.b;
    const z = clamp(Math.max(this.camT.z, minZ), 0.25, 4);
    const wx = this.wx(b.col, b.row), wy = this.wy(b.col, b.row) - (b.th * VS) / 2;
    this.camT = { z, x: wx - (i.l + aw / 2 - this.W / 2) / z, y: wy - (i.t + ah / 2 - this.H / 2) / z };
    if (!this.motion) this.cam = { ...this.camT };
  }

  // ---- data ------------------------------------------------------------
  setGraph(graph, opts = {}) {
    const old = this.graph;
    this.graph = graph;
    const fresh = !!opts.fresh || !old;
    if (fresh) { this.buildings.clear(); this.pipes.clear(); this.smoke.length = 0; }
    const cells = [...graph.cells.values()].sort((a, b) => a.col + a.row - (b.col + b.row) || a.row - b.row);
    const n = Math.max(1, cells.length);
    const healed = new Set(), changedVal = new Set();

    cells.forEach((cell, i) => {
      let b = this.buildings.get(cell.addr);
      const isNew = !b;
      if (isNew) {
        b = {
          addr: cell.addr, col: cell.col, row: cell.row, seed: (hash32(cell.addr) % 10000) / 10000,
          p: 0, t0: 0, h: 0, th: 0, err: 0, inh: 0, errT: 0, inhT: 0, dim: 1, dimT: 1,
          u: 0, d: 0, s: 0, uT: 0, dT: 0, sT: 0, hue: 252,
          hover: 0, hoverT: 0, flashAt: -9, flashK: 0, removing: false, poly: new Float32Array(12),
          sx: 0, sy: 0, hs: 0, vis: false, smokeAcc: 0, win: null, crack: null, cell,
        };
        this.buildings.set(cell.addr, b);
      } else {
        if (b.cell.error && !cell.error) healed.add(cell.addr);
        else if (!cell.error && b.cell.value !== cell.value) changedVal.add(cell.addr);
      }
      b.cell = cell; b.removing = false;
      b.th = heightOf(cell);
      b.errT = cell.origin ? 1 : 0;
      b.inhT = cell.error && !cell.origin ? 1 : 0;
      b.hue = this.theme.hues[cell.error ? 'number' : cell.kind === 'formula' ? (typeof cell.value === 'boolean' ? 'bool' : 'formula') : cell.kind] ?? 252;
      if (isNew) {
        b.h = b.th;
        if (fresh) { b.err = b.errT; b.inh = b.inhT; }
        b.t0 = this.motion ? this.time + (fresh ? 0.12 + (i / n) * 0.72 : 0.05) : -1;
        b.p = this.motion ? 0 : 1;
      }
      if (!this.motion) { b.h = b.th; b.err = b.errT; b.inh = b.inhT; }
    });
    for (const [addr, b] of this.buildings) if (!graph.cells.has(addr)) b.removing = true;

    if (opts.changed && !fresh && this.motion && graph.cells.has(opts.changed)) {
      for (const [addr, d] of graph.downstreamDistances(opts.changed)) {
        const b = this.buildings.get(addr);
        if (!b) continue;
        const k = healed.has(addr) ? 1 : addr === opts.changed ? 0.8 : changedVal.has(addr) ? 0.5 : 0;
        if (k > 0) { b.flashAt = this.time + d * 0.16; b.flashK = k; }
      }
    }
    this.rebuildPipes(graph);
    this.rebuildList();
    this.applyTilt();
    this.computeBounds();
    if (fresh) { this.userMoved = false; this.fit(true); if (this.motion) this.cam.z *= 0.9; }
    if (this.trace) this.setTrace(this.trace.sel, this.trace.up, this.trace.down);
  }

  rebuildList() {
    this.list = [...this.buildings.values()].sort((a, b) => a.col + a.row - (b.col + b.row) || a.col - b.col);
  }

  rebuildPipes(graph) {
    const keep = new Set();
    const make = (key, from, to, ext) => {
      keep.add(key);
      let p = this.pipes.get(key);
      if (!p) {
        p = { key, from, to, ext, vis: 0, dim: 1, dimT: 1, cu: 0, cd: 0, cuT: 0, cdT: 0, hv: 0, hvT: 0, dead: false, ph: [], len: 100, sp: 0.25 };
        this.pipes.set(key, p);
      }
      p.dead = false;
    };
    for (const cell of graph.cells.values()) {
      for (const d of cell.deps) make(`${d}>${cell.addr}`, d, cell.addr, null);
      cell.externals.forEach((e, i) => {
        const label = typeof e.ref === 'string' ? e.ref : 'range';
        make(`@${e.sheet}!${label}#${i}>${cell.addr}`, null, cell.addr, e.sheet);
      });
    }
    for (const [, p] of this.pipes) if (!keep.has(p.key)) p.dead = true;
    const live = [...this.pipes.values()].filter((p) => !p.dead);
    for (const p of live) {
      const t = this.buildings.get(p.to);
      if (p.from) {
        const f = this.buildings.get(p.from);
        p.len = Math.hypot(((f.col - f.row) - (t.col - t.row)) * TW / 2, ((f.col + f.row) - (t.col + t.row)) * TH / 2) + 40;
      } else p.len = 150;
      p.sp = 95 / (p.len + 60);
    }
    let per = live.map((p) => clamp(Math.round(p.len / 120), 1, 3));
    if (per.reduce((a, b) => a + b, 0) > MAX_PARTICLES) per = per.map(() => 1);
    live.forEach((p, i) => {
      const want = i < MAX_PARTICLES ? per[i] : 0;
      while (p.ph.length < want) p.ph.push(Math.random());
      p.ph.length = want;
    });
  }

  computeBounds() {
    let c1 = 1e9, r1 = 1e9, c2 = -1e9, r2 = -1e9;
    const live = [];
    for (const b of this.buildings.values()) {
      if (b.removing) continue;
      live.push({ col: b.col, row: b.row, h: b.th });
      c1 = Math.min(c1, b.col); c2 = Math.max(c2, b.col);
      r1 = Math.min(r1, b.row); r2 = Math.max(r2, b.row);
    }
    if (c1 > c2) { c1 = 1; c2 = 4; r1 = 1; r2 = 4; }
    const m = 0.5 + 0.9;
    this.platT = { c1: c1 - m, r1: r1 - m, c2: c2 + m, r2: r2 + m };
    if (this.plat.c2 - this.plat.c1 < 1.5) this.plat = { ...this.platT };
    // fit to the buildings, not the empty platform
    this.bounds = cityBounds(live, { tilt: this.tilt, hs: HS, vs: VS, pad: 24 });
  }

  // ---- camera ----------------------------------------------------------
  fit(instant) {
    if (!this.bounds) return;
    this.camT = fitCamera({ bounds: this.bounds, W: this.W, H: this.H, insets: this.insets });
    if (instant || !this.motion) this.cam = { ...this.camT };
  }
  resetCamera() { this.userMoved = false; this.fit(false); }

  panBy(dx, dy) {
    this.userMoved = true;
    this.camT.x -= dx / this.camT.z; this.camT.y -= dy / this.camT.z;
    this.cam.x = this.camT.x; this.cam.y = this.camT.y;
  }
  zoomAt(factor, sx, sy, instant) {
    this.userMoved = true;
    const z0 = this.camT.z, z1 = clamp(z0 * factor, 0.25, 4);
    const wx = (sx - this.W / 2) / z0 + this.camT.x, wy = (sy - this.H / 2) / z0 + this.camT.y;
    this.camT.z = z1;
    this.camT.x = wx - (sx - this.W / 2) / z1;
    this.camT.y = wy - (sy - this.H / 2) / z1;
    if (instant || !this.motion) this.cam = { ...this.camT };
  }

  controls(cb) {
    const c = this.canvas;
    const pts = new Map();
    let moved = 0, pinch = null, downAt = null, lastTap = null;
    const pos = (e) => [e.clientX - this.rect.left, e.clientY - this.rect.top];
    c.style.touchAction = 'none';
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, pos(e));
      if (pts.size === 1) { moved = 0; downAt = pos(e); }
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), cx: (a[0] + b[0]) / 2, cy: (a[1] + b[1]) / 2 };
        moved = 99;
      }
    });
    c.addEventListener('pointermove', (e) => {
      const p = pos(e);
      if (!pts.has(e.pointerId)) {
        if (e.pointerType === 'mouse') cb.onHover?.(this.hitTest(p[0], p[1]), e.clientX, e.clientY);
        return;
      }
      const prev = pts.get(e.pointerId);
      pts.set(e.pointerId, p);
      if (pts.size >= 2 && pinch) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        const cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2;
        this.panBy(cx - pinch.cx, cy - pinch.cy);
        if (pinch.d > 0) this.zoomAt(d / pinch.d, cx, cy, true);
        pinch = { d, cx, cy };
      } else {
        const dx = p[0] - prev[0], dy = p[1] - prev[1];
        moved += Math.abs(dx) + Math.abs(dy);
        if (moved > 5) { this.panBy(dx, dy); c.style.cursor = 'grabbing'; cb.onHover?.(null); }
      }
    });
    const up = (e) => {
      const p = pts.get(e.pointerId);
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch = null;
      c.style.cursor = '';
      if (p && e.type === 'pointerup' && moved <= 5 && downAt && pts.size === 0) {
        if (e.pointerType === 'touch') {
          const now = performance.now();
          if (lastTap && now - lastTap.t < 320 && Math.hypot(p[0] - lastTap.x, p[1] - lastTap.y) < 30) { lastTap = null; this.resetCamera(); return; }
          lastTap = { t: now, x: p[0], y: p[1] };
        }
        cb.onClick?.(this.hitTest(p[0], p[1]));
      }
    };
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
    c.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') cb.onHover?.(null); });
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const [x, y] = pos(e);
      this.zoomAt(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0016)), x, y);
    }, { passive: false });
    c.addEventListener('dblclick', () => this.resetCamera());
  }

  hitTest(x, y) {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const b = this.list[i];
      if (!b.vis || b.removing) continue;
      const q = b.poly;
      let inside = false;
      for (let a = 0, k = 5; a < 6; k = a++) {
        const xi = q[a * 2], yi = q[a * 2 + 1], xk = q[k * 2], yk = q[k * 2 + 1];
        if ((yi > y) !== (yk > y) && x < ((xk - xi) * (y - yi)) / (yk - yi) + xi) inside = !inside;
      }
      if (inside) return b.addr;
    }
    return null;
  }

  // ---- state from the UI ----------------------------------------------
  setHover(addr) {
    this.hover = addr;
    for (const b of this.buildings.values()) b.hoverT = b.addr === addr ? 1 : 0;
    for (const p of this.pipes.values()) p.hvT = addr && (p.from === addr || p.to === addr) ? 1 : 0;
  }
  setFocus(addr) { this.focus = addr; }

  setTrace(sel, up, down) {
    if (!sel) {
      this.trace = null; this.sel = null;
      for (const b of this.buildings.values()) { b.dimT = 1; b.uT = b.dT = b.sT = 0; }
      for (const p of this.pipes.values()) { p.dimT = 1; p.cuT = p.cdT = 0; }
      return;
    }
    this.trace = { sel, up, down }; this.sel = sel;
    for (const b of this.buildings.values()) {
      b.sT = b.addr === sel ? 1 : 0;
      b.uT = up.has(b.addr) ? 1 : 0;
      b.dT = down.has(b.addr) ? 1 : 0;
      b.dimT = b.sT || b.uT || b.dT ? 1 : 0.25;
    }
    const inUp = (a) => a === sel || up.has(a), inDown = (a) => a === sel || down.has(a);
    for (const p of this.pipes.values()) {
      const u = p.from ? inUp(p.from) && inUp(p.to) : inUp(p.to);
      const d = p.from ? inDown(p.from) && inDown(p.to) : false;
      p.cuT = u ? 1 : 0; p.cdT = d && !u ? 1 : 0;
      p.dimT = u || d ? 1 : 0.08;
    }
  }

  burst() {
    const cx = this.W / 2, cy = this.H / 2 - 10;
    const cols = [this.theme.pipe, this.theme.up, this.theme.down, [244, 114, 182], [255, 255, 255], [167, 139, 250]];
    this.rings.push({ x: cx, y: cy, r: 10, life: 0, col: this.theme.up });
    for (let i = 0; i < 130 && this.burstP.length < MAX_BURST; i++) {
      const a = Math.random() * Math.PI * 2, s = 80 + Math.random() * 360;
      this.burstP.push({ x: cx, y: cy, vx: Math.cos(a) * s, vy: Math.sin(a) * s * 0.7 - 80, life: 0, max: 1.1 + Math.random() * 1.2, col: cols[(Math.random() * cols.length) | 0], r: 1 + Math.random() * 2.2 });
    }
  }

  // ---- frame -----------------------------------------------------------
  frame(ts) {
    this.raf = requestAnimationFrame(this.frame);
    const dt = clamp((ts - this.last) / 1000 || 0.016, 0.001, 0.05);
    this.last = ts;
    if (this.motion) this.time += dt;
    this.update(dt);
    this.draw();
    this.frames++;
  }

  settle(sec) { for (let t = 0; t < sec; t += 1 / 30) { if (this.motion) this.time += 1 / 30; this.update(1 / 30); } }

  tw(rate, dt) { return this.motion ? 1 - Math.exp(-dt * rate) : 1; }

  update(dt) {
    const k = this.tw(9, dt), kc = this.tw(8, dt);
    const c = this.cam, t = this.camT;
    c.x += (t.x - c.x) * kc; c.y += (t.y - c.y) * kc; c.z += (t.z - c.z) * kc;
    const wantDrift = this.motion && !this.userMoved && !this.sel ? 1 : 0;
    this.dr += (wantDrift - this.dr) * this.tw(1.2, dt);
    this.dx = Math.sin(this.time * 0.45) * 7 * this.dr; this.dy = Math.cos(this.time * 0.33) * 4 * this.dr;
    for (const key of ['c1', 'r1', 'c2', 'r2']) this.plat[key] += (this.platT[key] - this.plat[key]) * this.tw(5, dt);
    let dirty = false;
    for (const b of this.buildings.values()) {
      if (b.removing) {
        b.p -= this.motion ? dt / 0.4 : 1;
        if (b.p <= 0) { this.buildings.delete(b.addr); dirty = true; continue; }
      } else if (b.p < 1 && this.time >= b.t0) b.p = Math.min(1, b.p + (this.motion ? dt / 0.55 : 1));
      b.h += (b.th - b.h) * k;
      b.err += (b.errT - b.err) * this.tw(4, dt);
      b.inh += (b.inhT - b.inh) * this.tw(4, dt);
      b.dim += (b.dimT - b.dim) * k;
      b.u += (b.uT - b.u) * k; b.d += (b.dT - b.d) * k; b.s += (b.sT - b.s) * k;
      b.hover += (b.hoverT - b.hover) * this.tw(14, dt);
      if (this.motion && b.errT && b.p > 0.9 && this.smoke.length < MAX_SMOKE) {
        b.smokeAcc += dt * 1.3;
        while (b.smokeAcc >= 1) {
          b.smokeAcc -= 1;
          const wx = (b.col - b.row) * TW / 2 + (Math.random() - 0.5) * 18, wy = (b.col + b.row) * TH / 2 - b.h * VS + (Math.random() - 0.5) * 6;
          this.smoke.push({ x: wx, y: wy, vx: (Math.random() - 0.3) * 6, vy: -(9 + Math.random() * 7), life: 0, max: 3 + Math.random() * 1.8, r: 5 + Math.random() * 4 });
        }
      }
    }
    if (dirty) { this.rebuildList(); this.computeBounds(); }
    for (const [key, p] of this.pipes) {
      const a = this.buildings.get(p.to), f = p.from ? this.buildings.get(p.from) : a;
      const ready = !p.dead && a && f && a.p >= 0.97 && f.p >= 0.97;
      p.vis = clamp(p.vis + (ready ? dt * 2.2 : -dt * 3) * (this.motion ? 1 : 100), 0, 1);
      if (p.dead && p.vis <= 0) { this.pipes.delete(key); continue; }
      p.hv += (p.hvT - p.hv) * k; p.dim += (p.dimT - p.dim) * k; p.cu += (p.cuT - p.cu) * k; p.cd += (p.cdT - p.cd) * k;
      if (this.motion) for (let i = 0; i < p.ph.length; i++) p.ph[i] = (p.ph[i] + dt * p.sp) % 1;
    }
    for (let i = this.smoke.length - 1; i >= 0; i--) {
      const s = this.smoke[i];
      s.life += dt; s.x += s.vx * dt; s.y += s.vy * dt;
      if (s.life > s.max) this.smoke.splice(i, 1);
    }
    for (let i = this.burstP.length - 1; i >= 0; i--) {
      const s = this.burstP[i];
      s.life += dt; s.x += s.vx * dt; s.y += s.vy * dt; s.vy += 260 * dt; s.vx *= 1 - dt * 0.8;
      if (s.life > s.max) this.burstP.splice(i, 1);
    }
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i]; r.life += dt; r.r += dt * 520;
      if (r.life > 1.1) this.rings.splice(i, 1);
    }
  }

  wx(col, row) { return (col - row) * TW / 2; }
  wy(col, row) { return (col + row) * TH / 2; }
  sxOf(x) { return (x - this.cam.x) * this.cam.z + this.W / 2 + this.dx; }
  syOf(y) { return (y - this.cam.y) * this.cam.z + this.H / 2 + this.dy; }

  draw() {
    const { ctx, W, H, dpr, cam } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = this.bg;
    ctx.fillRect(0, 0, W, H);
    this.drawSky();
    this.drawPlatform();
    const z = cam.z;
    const detail = this.list.length <= 300;
    for (const b of this.list) {
      b.sx = this.sxOf(this.wx(b.col, b.row));
      b.sy = this.syOf(this.wy(b.col, b.row));
      const p = easeOutCubic(b.p);
      b.hs = b.h * p * z * VS;
      b.vis = p > 0.01 && b.sx > -80 && b.sx < W + 80 && b.sy > -b.hs - 60 && b.sy < H + 60;
    }
    if (detail) for (const b of this.list) if (b.vis) this.drawGlow(b);
    for (const b of this.list) if (b.vis) this.drawBuilding(b, detail);
    this.drawPipes();
    this.drawSmoke();
    this.drawLabels();
    this.drawFocus();
    this.drawCoach();
    this.drawBurst();
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  drawSky() {
    const { ctx, W, H, theme: th } = this;
    const gx = this.sxOf(this.bounds ? (this.bounds.minX + this.bounds.maxX) / 2 : 0);
    const gy = this.syOf(this.bounds ? (this.bounds.minY + this.bounds.maxY) / 2 : 0);
    const rad = Math.max(W, H) * 0.7;
    const g = ctx.createRadialGradient(gx, gy, 0, gx, gy, rad);
    g.addColorStop(0, rgba(th.glow, th.glow[3]));
    g.addColorStop(1, rgba(th.glow, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    if (th.starA > 0) {
      ctx.fillStyle = '#fff';
      for (const s of this.stars) {
        const tw = this.motion ? 0.55 + 0.45 * Math.sin(this.time * s.sp + s.ph) : 0.8;
        ctx.globalAlpha = th.starA * tw * (s.big ? 1 : 0.7);
        const x = s.x * W, y = s.y * H;
        ctx.fillRect(x, y, s.s + (s.big ? 0.8 : 0), s.s + (s.big ? 0.8 : 0));
        if (s.big) { ctx.globalAlpha *= 0.35; ctx.fillRect(x - 3, y + 0.4, 7, 0.8); ctx.fillRect(x + 0.4, y - 3, 0.8, 7); }
      }
      ctx.globalAlpha = 1;
    }
  }

  drawPlatform() {
    const { ctx, theme: th, plat: p, cam } = this;
    const z = cam.z;
    const P = (c, r) => [this.sxOf(this.wx(c, r)), this.syOf(this.wy(c, r))];
    const a = P(p.c1, p.r1), b = P(p.c2, p.r1), c = P(p.c2, p.r2), d = P(p.c1, p.r2);
    const thick = 16 * z;
    ctx.fillStyle = rgba(th.platSide, th.platSide[3]);
    ctx.beginPath();
    ctx.moveTo(d[0], d[1]); ctx.lineTo(c[0], c[1]); ctx.lineTo(c[0], c[1] + thick); ctx.lineTo(d[0], d[1] + thick); ctx.closePath(); ctx.fill();
    ctx.fillStyle = rgba(th.platSide, th.platSide[3] * 0.7);
    ctx.beginPath();
    ctx.moveTo(c[0], c[1]); ctx.lineTo(b[0], b[1]); ctx.lineTo(b[0], b[1] + thick); ctx.lineTo(c[0], c[1] + thick); ctx.closePath(); ctx.fill();
    ctx.fillStyle = rgba(th.platTop, th.platTop[3]);
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.lineTo(c[0], c[1]); ctx.lineTo(d[0], d[1]); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = rgba(th.platEdge, th.platEdge[3]);
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.strokeStyle = rgba(th.platEdge, th.platEdge[3] * 0.6);
    ctx.beginPath();
    ctx.moveTo(d[0], d[1] + thick); ctx.lineTo(c[0], c[1] + thick); ctx.lineTo(b[0], b[1] + thick);
    ctx.moveTo(d[0], d[1]); ctx.lineTo(d[0], d[1] + thick);
    ctx.moveTo(c[0], c[1]); ctx.lineTo(c[0], c[1] + thick);
    ctx.moveTo(b[0], b[1]); ctx.lineTo(b[0], b[1] + thick);
    ctx.stroke();
    // grid on tile boundaries
    ctx.strokeStyle = rgba(th.grid, th.grid[3]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    const c0 = Math.ceil(p.c1 + 0.5) - 0.5, r0 = Math.ceil(p.r1 + 0.5) - 0.5;
    for (let col = c0; col < p.c2; col += 1) { const s = P(col, p.r1), e = P(col, p.r2); ctx.moveTo(s[0], s[1]); ctx.lineTo(e[0], e[1]); }
    for (let row = r0; row < p.r2; row += 1) { const s = P(p.c1, row), e = P(p.c2, row); ctx.moveTo(s[0], s[1]); ctx.lineTo(e[0], e[1]); }
    ctx.stroke();
  }

  tint(b) {
    const th = this.theme;
    let c = null, w = 0;
    if (b.u > 0.02) { c = th.up; w = b.u; }
    if (b.d > 0.02) { c = c ? mix(c, th.down, b.d / (b.d + b.u)) : th.down; w = Math.max(w, b.d); }
    if (b.s > 0.02) { c = th.name === 'dawn' ? [90, 60, 190] : [255, 255, 255]; w = b.s; }
    return c ? { c, w } : null;
  }

  drawGlow(b) {
    const { ctx, theme: th, cam } = this;
    const z = cam.z;
    const e = Math.max(b.err, b.inh * 0.6);
    const tn = this.tint(b);
    const flash = this.flashOf(b);
    const a = b.dim * easeOutCubic(b.p);
    let col = mix(this.hueRgb(b.hue, th), th.err, e);
    let amt = 0.17 + e * 0.25 + (tn ? tn.w * 0.35 : 0) + flash * 0.5 + b.hover * 0.15;
    if (e > 0.2 && this.motion) amt *= 0.8 + 0.2 * Math.sin(this.time * 2.2 + b.seed * 9);
    if (tn) col = mix(col, tn.c, tn.w * 0.8);
    if (th.name === 'dawn') amt *= 0.7;
    const r = TW * (0.7 + (tn ? tn.w * 0.25 : 0) + flash * 0.3) * z;
    ctx.save();
    ctx.globalCompositeOperation = th.name === 'dawn' ? 'source-over' : 'lighter';
    ctx.globalAlpha = a;
    ctx.translate(b.sx, b.sy + 2 * z);
    ctx.scale(1, 0.5);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
    g.addColorStop(0, rgba(col, amt));
    g.addColorStop(1, rgba(col, 0));
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  hueRgb(hue, th) {
    const s = 0.75, l = th.name === 'dawn' ? 0.62 : 0.6;
    const k = (n) => (n + hue / 30) % 12, a = s * Math.min(l, 1 - l);
    const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return [f(0) * 255, f(8) * 255, f(4) * 255];
  }

  flashOf(b) {
    if (!this.motion) return 0;
    const t = this.time - b.flashAt;
    return t > 0 && t < 1 ? (1 - t) * b.flashK : 0;
  }

  genWindows(b, rows) {
    const r = rng(hash32(b.addr) + rows);
    const lit = this.theme.name === 'dawn' ? 0.5 : 0.62;
    const mk = () => {
      const a = new Uint8Array(rows * 3);
      for (let i = 0; i < a.length; i++) {
        const x = r();
        a[i] = x > lit ? 0 : x < 0.06 ? 4 : x < 0.22 ? 3 : x < 0.5 ? 2 : 1;
      }
      return a;
    };
    b.win = { rows, left: mk(), right: mk() };
  }

  drawBuilding(b, detail) {
    const { ctx, theme: th, cam, time } = this;
    const z = cam.z;
    const H = b.hs;
    const hw = HS * TW * z, hh = HS * TH * z;
    const lift = 3 * b.hover * z;
    const cx = b.sx, cy = b.sy - lift;
    const e = b.err, inh = b.inh;
    const flash = this.flashOf(b);
    const tn = this.tint(b);
    const bad = Math.min(1, e + inh * 0.75);
    const hue = lerp(b.hue, 350, bad);
    const sat = lerp(th.sat, 86, Math.max(e, inh * 0.8));
    const fl = inh > 0.02 && this.motion ? 1 - inh * 0.45 * (0.5 + 0.5 * Math.sin(time * 9 + b.seed * 40) * Math.sin(time * 2.3 + b.seed * 17)) : 1;
    const dimBoost = (1 - b.inh * 0.3) * fl;
    const boost = flash * 22 + b.hover * 9 + (tn ? tn.w * 5 : 0);
    const L = th.light;
    const plaza = b.cell.kind === 'text' || (typeof b.cell.value === 'string' && !b.cell.error);
    const lt = (L.top + boost) * dimBoost, ll = (L.left + boost) * dimBoost, lr = (L.right + boost) * dimBoost;
    const fa = th.faceA;
    const N = [cx, cy - hh], Ee = [cx + hw, cy], S = [cx, cy + hh], Wv = [cx - hw, cy];
    const q = b.poly;
    q[0] = Wv[0]; q[1] = Wv[1] - H; q[2] = N[0]; q[3] = N[1] - H; q[4] = Ee[0]; q[5] = Ee[1] - H;
    q[6] = Ee[0]; q[7] = Ee[1]; q[8] = S[0]; q[9] = S[1]; q[10] = Wv[0]; q[11] = Wv[1];

    ctx.globalAlpha = b.dim * (b.removing ? easeOutCubic(b.p) : 1);
    ctx.globalCompositeOperation = 'source-over';

    // left face
    ctx.beginPath();
    ctx.moveTo(Wv[0], Wv[1]); ctx.lineTo(S[0], S[1]); ctx.lineTo(S[0], S[1] - H); ctx.lineTo(Wv[0], Wv[1] - H); ctx.closePath();
    if (detail && H > 6) {
      const g = ctx.createLinearGradient(0, S[1] - H, 0, S[1]);
      g.addColorStop(0, hsla(hue, sat, ll + 9, fa)); g.addColorStop(1, hsla(hue, sat, ll - 7, fa));
      ctx.fillStyle = g;
    } else ctx.fillStyle = hsla(hue, sat, ll, fa);
    ctx.fill();
    // right face
    ctx.beginPath();
    ctx.moveTo(S[0], S[1]); ctx.lineTo(Ee[0], Ee[1]); ctx.lineTo(Ee[0], Ee[1] - H); ctx.lineTo(S[0], S[1] - H); ctx.closePath();
    if (detail && H > 6) {
      const g = ctx.createLinearGradient(0, S[1] - H, 0, S[1]);
      g.addColorStop(0, hsla(hue, sat, lr + 8, fa)); g.addColorStop(1, hsla(hue, sat, lr - 6, fa));
      ctx.fillStyle = g;
    } else ctx.fillStyle = hsla(hue, sat, lr, fa);
    ctx.fill();

    // windows
    if (detail && !plaza && H > 14 * z && z > 0.45) {
      const rows = clamp(Math.floor(b.h * easeOutCubic(b.p) / 11), 1, 22);
      if (!b.win || b.win.rows !== rows) this.genWindows(b, rows);
      this.drawWindows(b, Wv, S, Ee, H, rows, bad, inh, fl);
    }

    // top face
    ctx.beginPath();
    ctx.moveTo(N[0], N[1] - H); ctx.lineTo(Ee[0], Ee[1] - H); ctx.lineTo(S[0], S[1] - H); ctx.lineTo(Wv[0], Wv[1] - H); ctx.closePath();
    if (detail && !plaza) {
      const g = ctx.createLinearGradient(Wv[0], Wv[1] - H, Ee[0], Ee[1] - H);
      g.addColorStop(0, hsla(hue, sat, lt + 6, fa)); g.addColorStop(1, hsla(hue, sat - 8, lt - 5, fa));
      ctx.fillStyle = g;
    } else ctx.fillStyle = hsla(hue, sat, lt, fa);
    ctx.fill();
    if (plaza) {
      const k = 0.6;
      ctx.beginPath();
      ctx.moveTo(cx, cy - H - hh * k); ctx.lineTo(cx + hw * k, cy - H); ctx.lineTo(cx, cy - H + hh * k); ctx.lineTo(cx - hw * k, cy - H); ctx.closePath();
      ctx.fillStyle = hsla(hue, sat, lt + (th.name === 'dawn' ? -8 : 10), 0.5);
      ctx.fill();
    }

    if (e > 0.02) this.drawCracks(b, Wv, S, Ee, H, e);

    if (tn) {
      ctx.beginPath();
      ctx.moveTo(N[0], N[1] - H); ctx.lineTo(Ee[0], Ee[1] - H); ctx.lineTo(S[0], S[1] - H); ctx.lineTo(Wv[0], Wv[1] - H); ctx.closePath();
      ctx.fillStyle = rgba(tn.c, 0.3 * tn.w);
      ctx.fill();
    }

    // edges
    const edge = tn ? mix([255, 255, 255], tn.c, 0.75 * tn.w) : bad > 0.1 ? mix([255, 255, 255], th.err, bad * 0.8) : th.name === 'dawn' ? [255, 255, 255] : [235, 240, 255];
    const ea = (th.name === 'dawn' ? 0.85 : 0.6) + b.hover * 0.3 + flash * 0.3;
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(1, (tn ? 1.6 : 1) * Math.min(z, 1.4));
    ctx.strokeStyle = rgba(edge, ea);
    ctx.beginPath();
    ctx.moveTo(N[0], N[1] - H); ctx.lineTo(Ee[0], Ee[1] - H); ctx.lineTo(S[0], S[1] - H); ctx.lineTo(Wv[0], Wv[1] - H); ctx.closePath();
    ctx.moveTo(S[0], S[1] - H); ctx.lineTo(S[0], S[1]);
    ctx.stroke();
    ctx.strokeStyle = rgba(edge, ea * 0.4);
    ctx.beginPath();
    ctx.moveTo(Wv[0], Wv[1] - H); ctx.lineTo(Wv[0], Wv[1]); ctx.lineTo(S[0], S[1]); ctx.lineTo(Ee[0], Ee[1]); ctx.lineTo(Ee[0], Ee[1] - H);
    ctx.stroke();

    // rooftop beacon on tall towers
    if (!plaza && b.h > 42 && b.err < 0.5) {
      const bl = this.motion ? 0.5 + 0.5 * Math.sin(time * 2 + b.seed * 10) : 0.8;
      ctx.globalCompositeOperation = th.name === 'dawn' ? 'source-over' : 'lighter';
      ctx.fillStyle = rgba(tn ? tn.c : th.pipe, 0.25 + 0.6 * bl);
      ctx.beginPath(); ctx.arc(cx, cy - H - 2 * z, 2.2 * z + 1, 0, 6.3); ctx.fill();
    }
    // ember glow above cracked buildings
    if (e > 0.05) {
      const pulse = this.motion ? 0.75 + 0.25 * Math.sin(time * 3 + b.seed * 12) : 0.9;
      const r = 46 * z;
      ctx.globalCompositeOperation = th.name === 'dawn' ? 'source-over' : 'lighter';
      const g = ctx.createRadialGradient(cx, cy - H, 0, cx, cy - H, r);
      g.addColorStop(0, rgba(th.err, 0.5 * e * pulse));
      g.addColorStop(1, rgba(th.err, 0));
      ctx.fillStyle = g;
      ctx.fillRect(cx - r, cy - H - r, r * 2, r * 2);
    }
    if (flash > 0.02) {
      ctx.globalCompositeOperation = th.name === 'dawn' ? 'source-over' : 'lighter';
      ctx.beginPath();
      ctx.moveTo(N[0], N[1] - H); ctx.lineTo(Ee[0], Ee[1] - H); ctx.lineTo(S[0], S[1] - H); ctx.lineTo(Wv[0], Wv[1] - H); ctx.closePath();
      ctx.fillStyle = rgba(th.pipe, 0.55 * flash);
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  drawWindows(b, W0, S0, E0, H, rows, bad, inh, fl) {
    const { ctx, theme: th, time } = this;
    const col = mix(th.win, th.err, Math.min(1, bad * 1.1));
    const alpha = [0, 0.3, 0.58, 0.95];
    const faceDim = th.name === 'dawn' ? 0.9 : 1;
    const draw = (P0, P1, arr, shade) => {
      const du = P1[0] - P0[0], dv = P1[1] - P0[1];
      const quad = (c, r) => {
        const u0 = (c + 0.2) / 3, u1 = (c + 0.8) / 3;
        const v0 = 0.07 + ((r + 0.25) / rows) * 0.86, v1 = 0.07 + ((r + 0.8) / rows) * 0.86;
        ctx.moveTo(P0[0] + du * u0, P0[1] + dv * u0 - H * v0);
        ctx.lineTo(P0[0] + du * u1, P0[1] + dv * u1 - H * v0);
        ctx.lineTo(P0[0] + du * u1, P0[1] + dv * u1 - H * v1);
        ctx.lineTo(P0[0] + du * u0, P0[1] + dv * u0 - H * v1);
        ctx.closePath();
      };
      for (let lvl = 1; lvl <= 3; lvl++) {
        let any = false;
        ctx.beginPath();
        for (let r = 0; r < rows; r++) for (let c = 0; c < 3; c++) if (arr[r * 3 + c] === lvl) { quad(c, r); any = true; }
        if (any) { ctx.fillStyle = rgba(col, alpha[lvl] * shade * faceDim * (inh > 0.02 ? fl : 1)); ctx.fill(); }
      }
      for (let r = 0; r < rows; r++) for (let c = 0; c < 3; c++) if (arr[r * 3 + c] === 4) {
        const tw = this.motion ? 0.5 + 0.5 * Math.sin(time * 1.4 + (r * 3 + c) * 1.7 + b.seed * 30) : 0.7;
        ctx.beginPath(); quad(c, r);
        ctx.fillStyle = rgba(col, (0.1 + 0.85 * tw) * shade * faceDim);
        ctx.fill();
      }
    };
    draw(W0, S0, b.win.left, 0.9);
    draw(S0, E0, b.win.right, 0.62);
  }

  drawCracks(b, W0, S0, E0, H, e) {
    const { ctx, theme: th, cam } = this;
    if (!b.crack) {
      const r = rng(hash32(b.addr) ^ 0x9e3779b9);
      const mk = (u0) => {
        const pts = [[u0, 1]];
        let u = u0, v = 1;
        while (v > 0.15) { v -= 0.1 + r() * 0.12; u = clamp(u + (r() - 0.5) * 0.22, 0.08, 0.92); pts.push([u, v]); }
        return pts;
      };
      b.crack = { l: mk(0.35 + r() * 0.3), r: mk(0.3 + r() * 0.4) };
    }
    const lw = Math.max(1, 1.8 * Math.min(cam.z, 1.6));
    const stroke = (P0, P1, pts) => {
      const n = Math.max(2, Math.ceil(pts.length * e));
      ctx.beginPath();
      for (let i = 0; i < n && i < pts.length; i++) {
        const [u, v] = pts[i];
        const x = P0[0] + (P1[0] - P0[0]) * u, y = P0[1] + (P1[1] - P0[1]) * u - H * v;
        if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      }
      ctx.lineWidth = lw + 2.5; ctx.strokeStyle = 'rgba(40,0,10,0.55)'; ctx.stroke();
      ctx.lineWidth = lw; ctx.strokeStyle = rgba(mix(th.err, [255, 255, 255], 0.55), 0.95); ctx.stroke();
    };
    stroke(W0, S0, b.crack.l);
    stroke(S0, E0, b.crack.r);
  }

  pipeEnds(p) {
    const z = this.cam.z;
    const t = this.buildings.get(p.to);
    if (!t) return null;
    let x0, y0;
    if (p.from) {
      const f = this.buildings.get(p.from);
      if (!f) return null;
      x0 = f.sx; y0 = f.sy - f.hs - 2 * z - 3 * f.hover * z;
    } else {
      x0 = this.sxOf(this.wx(this.plat.c1, t.row)); y0 = this.syOf(this.wy(this.plat.c1, t.row)) - 4 * z;
    }
    return [x0, y0, t.sx, t.sy - t.hs - 2 * z - 3 * t.hover * z];
  }

  drawPipes() {
    const { ctx, theme: th, cam } = this;
    const z = cam.z;
    const additive = th.blend === 'lighter';
    ctx.globalCompositeOperation = th.blend;
    ctx.lineCap = 'round';
    ctx.globalAlpha = 1;
    for (const p of this.pipes.values()) {
      if (p.vis <= 0.001) continue;
      const pe = this.pipeEnds(p);
      if (!pe) continue;
      const [x0, y0, x2, y2] = pe;
      const f = p.from ? this.buildings.get(p.from) : null;
      const dist = Math.hypot(x2 - x0, y2 - y0);
      const cx = (x0 + x2) / 2, cy = (y0 + y2) / 2 - (16 * z + dist * 0.28);
      const vis = easeOutCubic(p.vis);
      let ex = x2, ey = y2, qx = cx, qy = cy;
      if (vis < 0.999) {
        qx = lerp(x0, cx, vis); qy = lerp(y0, cy, vis);
        ex = (1 - vis) * (1 - vis) * x0 + 2 * (1 - vis) * vis * cx + vis * vis * x2;
        ey = (1 - vis) * (1 - vis) * y0 + 2 * (1 - vis) * vis * cy + vis * vis * y2;
      }
      const bad = f ? Math.max(f.err, f.inh * 0.8) : 0;
      let col = mix(th.pipe, th.err, Math.min(1, bad));
      if (p.cu > 0.01) col = mix(col, th.up, p.cu);
      if (p.cd > 0.01) col = mix(col, th.down, p.cd);
      const flash = f ? this.flashOf(f) : 0;
      const a = p.dim * th.pipeA * (1 + flash * 1.2) * (bad > 0.3 ? 0.65 : 1);
      const emph = Math.max(p.cu, p.cd, p.hv);
      const al = a * lerp(0.3, 1, emph);
      const boost = 1 + emph * 0.8;
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.quadraticCurveTo(qx, qy, ex, ey);
      ctx.lineWidth = 5 * z + 1; ctx.strokeStyle = rgba(col, 0.09 * al * boost); ctx.stroke();
      ctx.lineWidth = 2.2 * z + 0.8; ctx.strokeStyle = rgba(col, 0.2 * al * boost); ctx.stroke();
      ctx.lineWidth = Math.max(0.8, 0.9 * z); ctx.strokeStyle = rgba(mix(col, [255, 255, 255], additive ? 0.35 : 0), Math.min(1, 0.8 * al)); ctx.stroke();
      if (!p.from) this.drawPortal(x0, y0, col, a, z);
      if (this.motion && p.vis > 0.99) {
        const pcol = mix(col, [255, 255, 255], additive ? 0.5 : 0);
        for (const t of p.ph) {
          const u = 1 - t;
          const px = u * u * x0 + 2 * u * t * cx + t * t * x2, py = u * u * y0 + 2 * u * t * cy + t * t * y2;
          const fade = Math.min(1, t * 6, (1 - t) * 6);
          ctx.fillStyle = rgba(col, 0.28 * a * fade);
          ctx.beginPath(); ctx.arc(px, py, 4.5 * z + 1.5, 0, 6.3); ctx.fill();
          ctx.fillStyle = rgba(pcol, Math.min(1, 0.95 * a * fade));
          ctx.beginPath(); ctx.arc(px, py, 1.4 * z + 0.6, 0, 6.3); ctx.fill();
        }
      }
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  drawPortal(x, y, col, a, z) {
    const { ctx } = this;
    ctx.strokeStyle = rgba(col, 0.7 * a);
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x, y - 7 * z); ctx.lineTo(x + 12 * z, y); ctx.lineTo(x, y + 7 * z); ctx.lineTo(x - 12 * z, y); ctx.closePath();
    ctx.stroke();
  }

  drawSmoke() {
    const { ctx, cam } = this;
    const z = cam.z;
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    for (const s of this.smoke) {
      const t = s.life / s.max;
      const r = (s.r + t * 18) * z;
      const x = this.sxOf(s.x), y = this.syOf(s.y);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      const a = 0.24 * Math.sin(Math.PI * Math.min(1, t * 1.15));
      const c = this.theme.name === 'dawn' ? [120, 60, 80] : [170, 50, 80];
      g.addColorStop(0, rgba(c, a)); g.addColorStop(1, rgba(c, 0));
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
  }

  labelText(c) {
    const cut = (t) => (t.length > 16 ? t.slice(0, 15) + '\u2026' : t);
    if (c.error) return c.value.code;
    if (c.kind === 'text') return cut(c.raw);
    if (typeof c.value === 'number') return compact(c.value);
    if (typeof c.value === 'string') return cut(c.value);
    return c.value ? 'TRUE' : 'FALSE';
  }

  longLabel(c) {
    const raw = c.kind === 'formula' ? (c.raw.length > 26 ? c.raw.slice(0, 25) + '\u2026' : c.raw) + '  =  ' : '';
    return `${c.addr}  ${raw}${this.labelText(c)}`;
  }

  drawLabels() {
    const { ctx, theme: th, cam, graph: g } = this;
    const z = cam.z;
    if (!g || z < 0.3) return;
    const cells = [];
    for (const b of this.list) {
      if (b.removing) continue;
      const c = b.cell;
      cells.push({ addr: b.addr, col: b.col, row: b.row, kind: c.kind === 'text' || (typeof c.value === 'string' && !c.error) ? 'text' : 'number', height: b.h, depth: b.col + b.row });
    }
    const neighbours = (a) => { const c = g.get(a); return c ? [...c.deps, ...(g.dependents.get(a) || [])] : []; };
    const picked = pickLabels({ cells, sel: this.sel, hover: this.hover, neighbours, topN: 8 });
    const fs = clamp(9 + z * 3, 10, 14);
    ctx.font = `600 ${fs}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const items = [];
    for (const pk of picked) {
      const b = this.buildings.get(pk.addr);
      if (!b || !b.vis || b.p < 0.7) continue;
      const text = this.touchLabels && pk.addr === this.sel ? this.longLabel(b.cell) : this.labelText(b.cell);
      const w = ctx.measureText(text).width + 12, h = fs + 7;
      items.push({ b, text, w, h, x: b.sx - w / 2, y: b.sy - b.hs - 6 * z - 3 * b.hover * z - h });
    }
    const dark = th.name !== 'dawn';
    for (const it of cullLabels(items)) {
      const { b } = it;
      const c = b.cell;
      const flick = b.inh > 0.5 && this.motion ? 0.75 + 0.25 * Math.sin(this.time * 7 + b.seed * 30) : 1;
      ctx.globalAlpha = clamp(b.dim * easeOutCubic(b.p) * flick, 0, 1);
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(it.x, it.y, it.w, it.h, it.h / 2); else ctx.rect(it.x, it.y, it.w, it.h);
      ctx.fillStyle = dark ? 'rgba(10,8,36,0.74)' : 'rgba(255,255,255,0.8)';
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = c.error ? rgba(th.err, 0.8) : dark ? 'rgba(255,255,255,0.16)' : 'rgba(90,60,170,0.25)';
      ctx.stroke();
      ctx.fillStyle = c.error ? rgba(dark ? mix(th.err, [255, 255, 255], 0.35) : th.err, 1) : rgba(th.label, 1);
      ctx.fillText(it.text, b.sx, it.y + it.h / 2 + 0.5);
    }
    ctx.globalAlpha = 1;
  }

  drawFocus() {
    const { ctx, cam } = this;
    const z = cam.z;
    const dawn = this.theme.name === 'dawn';
    const pulse = this.motion ? 0.6 + 0.4 * Math.sin(this.time * 4) : 1;
    const ring = (b, col, dash, w) => {
      const hw = HS * TW * z * 1.28, hh = HS * TH * z * 1.28;
      ctx.setLineDash(dash);
      ctx.lineWidth = w;
      ctx.strokeStyle = col;
      ctx.beginPath();
      ctx.moveTo(b.sx, b.sy - hh); ctx.lineTo(b.sx + hw, b.sy); ctx.lineTo(b.sx, b.sy + hh); ctx.lineTo(b.sx - hw, b.sy); ctx.closePath();
      ctx.stroke();
      ctx.setLineDash([]);
    };
    ctx.globalAlpha = 1;
    if (this.sel) {
      const b = this.buildings.get(this.sel);
      if (b && b.vis) ring(b, rgba(dawn ? [90, 60, 190] : [255, 255, 255], 0.55 + 0.4 * pulse), [], 2);
    }
    if (this.focus) {
      const b = this.buildings.get(this.focus);
      if (b && b.vis) {
        const c = dawn ? '#3b2a8c' : '#ffffff';
        ring(b, c, [6, 4], 2.5);
        ctx.strokeStyle = c;
        ctx.lineWidth = 2;
        const q = b.poly;
        ctx.beginPath();
        ctx.moveTo(q[0], q[1]); ctx.lineTo(q[2], q[3]); ctx.lineTo(q[4], q[5]); ctx.lineTo(q[6], q[7]); ctx.lineTo(q[8], q[9]); ctx.lineTo(q[10], q[11]); ctx.closePath();
        ctx.stroke();
      }
    }
  }

  drawCoach() {
    const addr = this.coach;
    if (!addr || this.sel) return;
    const b = this.buildings.get(addr);
    if (!b || !b.vis || b.p < 0.9) return;
    const { ctx, theme: th, cam } = this;
    const z = cam.z;
    ctx.globalAlpha = 1;
    const t = this.motion ? (this.time % 1.5) / 1.5 : 0.3;
    for (const k of [0, 0.5]) {
      const u = (t + k) % 1, sc = 1.1 + u * 1.2;
      const hw = HS * TW * z * sc, hh = HS * TH * z * sc;
      ctx.strokeStyle = rgba(th.err, 0.85 * (1 - u));
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(b.sx, b.sy - hh); ctx.lineTo(b.sx + hw, b.sy); ctx.lineTo(b.sx, b.sy + hh); ctx.lineTo(b.sx - hw, b.sy); ctx.closePath();
      ctx.stroke();
    }
    const fs = clamp(11 + z * 3, 12, 15);
    ctx.font = `700 ${fs}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const w = ctx.measureText(this.coachText).width + 24, h = fs + 14;
    const bob = this.motion ? Math.sin(this.time * 4) * 2.5 : 0;
    const x = clamp(b.sx - w / 2, 6, this.W - w - 6);
    const y = b.sy - b.hs - 6 * z - (fs + 7) - 14 - h + bob;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, h / 2); else ctx.rect(x, y, w, h);
    ctx.fillStyle = rgba(th.err, 0.95);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(b.sx - 6, y + h - 1); ctx.lineTo(b.sx + 6, y + h - 1); ctx.lineTo(b.sx, y + h + 7); ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillText(this.coachText, x + w / 2, y + h / 2 + 0.5);
  }

  drawBurst() {
    if (!this.burstP.length && !this.rings.length) return;
    const { ctx } = this;
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 1;
    for (const r of this.rings) {
      ctx.strokeStyle = rgba(r.col, 0.6 * (1 - r.life / 1.1));
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.ellipse(r.x, r.y, r.r, r.r * 0.5, 0, 0, 6.3); ctx.stroke();
    }
    for (const s of this.burstP) {
      const a = 1 - s.life / s.max;
      ctx.fillStyle = rgba(s.col, 0.25 * a);
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r * 4, 0, 6.3); ctx.fill();
      ctx.fillStyle = rgba(s.col, a);
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 6.3); ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
  }
}
