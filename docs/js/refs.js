// A1-style reference parsing. No dependencies.

export const MAX_COL = 16384; // XFD
export const MAX_ROW = 1048576;

export function colToNum(letters) {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64;
  return n;
}

export function numToCol(n) {
  let s = '';
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

export const makeAddr = (col, row) => numToCol(col) + row;

const REF_RE = /^(?:(?:'((?:[^']|'')+)'|([A-Za-z_][\w.]*))!)?(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})$/;

// "$B$2", "Sheet2!A1", "'My Sheet'!A1" -> {sheet, col, row, absCol, absRow, addr} or null
export function parseRef(text) {
  const m = REF_RE.exec(String(text).trim());
  if (!m) return null;
  const col = colToNum(m[4]);
  const row = Number(m[6]);
  if (col < 1 || col > MAX_COL || row < 1 || row > MAX_ROW) return null;
  const sheet = m[1] ? m[1].replace(/''/g, "'") : m[2] || null;
  return { sheet, col, row, absCol: m[3] === '$', absRow: m[5] === '$', addr: makeAddr(col, row) };
}

// plain "B2" -> {col,row}
export function parseAddr(addr) {
  const r = parseRef(addr);
  return r && !r.sheet ? { col: r.col, row: r.row } : null;
}

// "A1:C3" / "Sheet2!A1:B2" -> normalized {sheet, c1, r1, c2, r2}
export function parseRange(text) {
  const s = String(text).trim();
  const i = s.indexOf(':');
  if (i < 0) return null;
  const a = parseRef(s.slice(0, i));
  const b = parseRef(s.slice(i + 1));
  if (!a || !b || b.sheet) return null;
  return {
    sheet: a.sheet,
    c1: Math.min(a.col, b.col),
    r1: Math.min(a.row, b.row),
    c2: Math.max(a.col, b.col),
    r2: Math.max(a.row, b.row),
  };
}

export const rangeSize = (r) => (r.c2 - r.c1 + 1) * (r.r2 - r.r1 + 1);

// Expand a range to addresses in row-major order. Refuses absurd sizes.
export function expandRange(range, max = 100000) {
  const r = typeof range === 'string' ? parseRange(range) : range;
  if (!r) throw new Error('bad range');
  if (rangeSize(r) > max) throw new RangeError('range too large to expand');
  const out = [];
  for (let row = r.r1; row <= r.r2; row++) for (let col = r.c1; col <= r.c2; col++) out.push(makeAddr(col, row));
  return out;
}

export const inRange = (col, row, r) => col >= r.c1 && col <= r.c2 && row >= r.r1 && row <= r.r2;
