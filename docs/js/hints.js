// Suggested fixes for the "Hint" button. Pure functions, no DOM.
import { colToNum, numToCol, makeAddr } from './refs.js';

const REF_RE = /(^|[^A-Za-z0-9_$!'.])(\$?)([A-Z]{1,3})(\$?)(\d+)(?![\w(])/g;

// Shift relative column references by dcol, as copy-paste across columns would.
export function shiftFormula(raw, dcol) {
  let bad = false;
  const out = raw.replace(REF_RE, (m, pre, ac, col, ar, row) => {
    if (ac) return m;
    const n = colToNum(col) + dcol;
    if (n < 1) { bad = true; return m; }
    return pre + numToCol(n) + ar + row;
  });
  return bad ? null : out;
}

// Which cell the Hint button should work on: the selected source error, the source behind a
// selected inherited error, or the first remaining problem.
export function findProblemTarget(graph, sel) {
  const c = sel && graph.get(sel);
  if (c && c.error) {
    if (c.origin) return sel;
    const up = [...graph.upstream(sel)].find((a) => graph.get(a).origin);
    if (up) return up;
  }
  const first = graph.problems().list[0];
  return first ? first.addr : null;
}

export function suggestFix(graph, addr) {
  const c = graph.get(addr);
  if (!c || !c.error || c.kind !== 'formula') return null;
  const code = c.value.code;
  const body = c.raw.slice(1);
  if (code === '#DIV/0!') return { addr, text: `=IFERROR(${body},0)`, why: 'Wrap the division so a zero divisor shows 0.' };
  if (code === '#REF!') {
    for (const d of [-1, 1, -2, 2]) {
      if (c.col + d < 1) continue;
      const s = graph.get(makeAddr(c.col + d, c.row));
      if (s && s.kind === 'formula' && !s.error) {
        const t = shiftFormula(s.raw, -d);
        if (t && !t.includes('#')) return { addr, text: t, why: `Copy the pattern from ${s.addr}.` };
      }
    }
    return { addr, text: c.raw.replace(/#REF!/gi, '0'), why: 'Replace the broken reference with 0.' };
  }
  if (code === '#CIRC!') {
    const comp = graph.cycles.find((cc) => cc.includes(addr)) || [];
    const members = new Set(comp);
    const text = c.raw.replace(REF_RE, (m, pre, ac, col, ar, row) => {
      const a = col + row;
      if (!members.has(a)) return m;
      const out = [...graph.get(a).deps].filter((d) => !members.has(d)).sort()[0];
      return pre + (out ?? '0');
    });
    return { addr, text, why: 'Break the loop by pointing at a cell outside it.' };
  }
  return { addr, text: `=IFERROR(${body},0)`, why: 'Wrap the formula so it shows 0 instead of an error.' };
}
