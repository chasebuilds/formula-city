// The paste format: one cell per line, `A1: =SUM(B1:B3)` or `B2: 42`.
import { parseAddr, makeAddr } from './refs.js';

export const MAX_CELLS = 5000;

export function parseText(text) {
  const cells = new Map();
  for (const line of String(text).split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i < 1) continue;
    const a = parseAddr(line.slice(0, i).trim());
    if (!a) continue;
    const raw = line.slice(i + 1).trim();
    if (raw === '') continue;
    cells.set(makeAddr(a.col, a.row), raw);
    if (cells.size >= MAX_CELLS) break;
  }
  return cells;
}

export function toText(cells) {
  const rows = [...cells].map(([addr, raw]) => ({ addr, raw, ...parseAddr(addr) }));
  rows.sort((x, y) => x.row - y.row || x.col - y.col);
  return rows.map((r) => `${r.addr}: ${r.raw}`).join('\n');
}

// Enter in the formula box applies the edit once: not again while the key is
// held (auto-repeat), and not while an IME is still composing text.
export function isApplyKey(e) {
  return e.key === 'Enter' && !e.repeat && !e.isComposing;
}
