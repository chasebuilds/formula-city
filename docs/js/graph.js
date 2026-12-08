// Dependency graph: parse cells, order them, detect cycles, recalculate.
import { parseAddr, makeAddr, rangeSize } from './refs.js';
import { parse, collectRefs, evaluate, err, isErr, FormulaSyntaxError } from './formula.js';

const NUM_RE = /^[-+]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

export function classify(text) {
  const s = String(text ?? '').trim();
  if (s === '') return null;
  if (s[0] === '=' && s.length > 1) return { kind: 'formula', src: s.slice(1) };
  if (NUM_RE.test(s)) return { kind: 'number', value: Number(s) };
  return { kind: 'text', value: s };
}

// Tarjan's SCC, iterative. Emits components precedents-first (topological for the condensation).
function components(nodes, depsOf) {
  let index = 0;
  const idx = new Map(), low = new Map(), onStack = new Set(), stack = [], out = [];
  for (const root of nodes) {
    if (idx.has(root)) continue;
    idx.set(root, index); low.set(root, index); index++;
    stack.push(root); onStack.add(root);
    const work = [[root, depsOf(root)[Symbol.iterator]()]];
    while (work.length) {
      const [v, it] = work[work.length - 1];
      const n = it.next();
      if (!n.done) {
        const w = n.value;
        if (!idx.has(w)) {
          idx.set(w, index); low.set(w, index); index++;
          stack.push(w); onStack.add(w);
          work.push([w, depsOf(w)[Symbol.iterator]()]);
        } else if (onStack.has(w)) low.set(v, Math.min(low.get(v), idx.get(w)));
      } else {
        work.pop();
        if (work.length) {
          const parent = work[work.length - 1][0];
          low.set(parent, Math.min(low.get(parent), low.get(v)));
        }
        if (low.get(v) === idx.get(v)) {
          const comp = [];
          let w;
          do { w = stack.pop(); onStack.delete(w); comp.push(w); } while (w !== v);
          out.push(comp);
        }
      }
    }
  }
  return out;
}

export class Graph {
  constructor(raw = new Map()) {
    this.raw = new Map();
    for (const [a, t] of raw instanceof Map ? raw : Object.entries(raw)) {
      const p = parseAddr(a);
      if (p && String(t).trim() !== '') this.raw.set(makeAddr(p.col, p.row), String(t).trim());
    }
    this.recalc();
  }

  setCell(addr, text) {
    const p = parseAddr(addr);
    if (!p) throw new Error(`bad address ${addr}`);
    const a = makeAddr(p.col, p.row);
    if (String(text ?? '').trim() === '') this.raw.delete(a);
    else this.raw.set(a, String(text).trim());
    this.recalc();
  }

  // Cells inside a range: walk the rectangle when it is small, otherwise scan the (smaller) cell set.
  rangeCells(r) {
    const out = [];
    if (rangeSize(r) <= this.cells.size) {
      for (let row = r.r1; row <= r.r2; row++) for (let col = r.c1; col <= r.c2; col++) { const c = this.pos.get(row * 16385 + col); if (c) out.push(c); }
    } else for (const c of this.cells.values()) if (c.col >= r.c1 && c.col <= r.c2 && c.row >= r.r1 && c.row <= r.r2) out.push(c);
    return out;
  }

  get(addr) { return this.cells.get(addr); }
  has(addr) { return this.cells.has(addr); }

  recalc() {
    const cells = new Map();
    for (const [addr, text] of this.raw) {
      const p = parseAddr(addr);
      const c = classify(text);
      const cell = {
        addr, col: p.col, row: p.row, raw: text, kind: c.kind, ast: null, syntaxError: false,
        value: c.kind === 'formula' ? null : c.value, deps: new Set(), externals: [],
        error: false, origin: false, cyclic: false,
      };
      if (c.kind === 'formula') {
        try { cell.ast = parse(c.src); } catch (e) {
          if (!(e instanceof FormulaSyntaxError)) throw e;
          cell.syntaxError = true;
        }
      }
      cells.set(addr, cell);
    }
    this.cells = cells;
    this.pos = new Map([...cells.values()].map((c) => [c.row * 16385 + c.col, c]));

    // edges: dependent -> precedents (only precedents that exist)
    for (const cell of cells.values()) {
      if (!cell.ast) continue;
      const seenExt = new Set();
      for (const r of collectRefs(cell.ast)) {
        if (r.sheet) {
          const key = r.kind === 'ref' ? `${r.sheet}!${r.addr}` : `${r.sheet}!${JSON.stringify(r.range)}`;
          if (!seenExt.has(key)) { seenExt.add(key); cell.externals.push({ sheet: r.sheet, ref: r.kind === 'ref' ? r.addr : r.range }); }
        } else if (r.kind === 'ref') {
          if (cells.has(r.addr)) cell.deps.add(r.addr);
        } else {
          for (const o of this.rangeCells(r.range)) cell.deps.add(o.addr);
        }
      }
    }
    this.dependents = new Map([...cells.keys()].map((a) => [a, new Set()]));
    for (const cell of cells.values()) for (const d of cell.deps) this.dependents.get(d).add(cell.addr);

    const sorted = [...cells.values()].sort((a, b) => a.row - b.row || a.col - b.col).map((c) => c.addr);
    const comps = components(sorted, (a) => cells.get(a).deps);
    this.order = [];
    this.cycles = [];
    for (const comp of comps) {
      const cyclic = comp.length > 1 || cells.get(comp[0]).deps.has(comp[0]);
      if (cyclic) this.cycles.push(comp);
      for (const a of comp) { this.order.push(a); cells.get(a).cyclic = cyclic; }
    }

    const ctx = {
      cell: (a) => { const c = cells.get(a); return c ? c.value : null; },
      range: (r) => this.rangeCells(r).map((o) => o.value),
    };
    for (const a of this.order) {
      const c = cells.get(a);
      if (c.kind !== 'formula') continue;
      if (c.cyclic) c.value = err('#CIRC!');
      else if (c.syntaxError) c.value = err('#ERROR!');
      else c.value = evaluate(c.ast, ctx) ?? 0;
    }
    for (const c of cells.values()) {
      c.error = isErr(c.value);
      c.origin = c.error && (c.cyclic || ![...c.deps].some((d) => cells.get(d).error));
    }
  }

  closure(addr, edges) {
    const seen = new Set();
    const queue = [addr];
    while (queue.length) {
      for (const n of edges.get(queue.pop()) ?? []) {
        if (!seen.has(n)) { seen.add(n); queue.push(n); }
      }
    }
    seen.delete(addr);
    return seen;
  }
  upstream(addr) { return this.closure(addr, new Map([...this.cells].map(([a, c]) => [a, c.deps]))); }
  downstream(addr) { return this.closure(addr, this.dependents); }

  // Distance (in edges) from `addr` to each downstream cell, for the "relight wave".
  downstreamDistances(addr) {
    const dist = new Map([[addr, 0]]);
    const queue = [addr];
    for (let i = 0; i < queue.length; i++) {
      for (const n of this.dependents.get(queue[i]) ?? []) {
        if (!dist.has(n)) { dist.set(n, dist.get(queue[i]) + 1); queue.push(n); }
      }
    }
    return dist;
  }

  // Problems the player can fix: each origin error outside a cycle, plus each cycle.
  problems() {
    const list = [];
    for (const c of this.cells.values()) if (c.origin && !c.cyclic) list.push({ addr: c.addr, code: c.value.code });
    for (const comp of this.cycles) {
      const sorted = [...comp].sort((a, b) => this.cells.get(a).row - this.cells.get(b).row || this.cells.get(a).col - this.cells.get(b).col);
      list.push({ addr: sorted[0], code: '#CIRC!', cells: comp });
    }
    return { count: list.length, list };
  }
}
