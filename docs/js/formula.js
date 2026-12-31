// Tokenizer, recursive-descent parser and evaluator for a spreadsheet formula subset.
import { parseRef, parseRange } from './refs.js';

export class FormulaError {
  constructor(code) { this.code = code; }
  toString() { return this.code; }
}
export const isErr = (v) => v instanceof FormulaError;
export const err = (code) => new FormulaError(code);

export class FormulaSyntaxError extends Error {}

const REF_TOKEN = /^(?:(?:'(?:[^']|'')+'|[A-Za-z_][\w.]*)!)?\$?[A-Za-z]{1,3}\$?\d+(?::\$?[A-Za-z]{1,3}\$?\d+)?(?![\w(.])/;
const ERR_TOKEN = /^#(?:DIV\/0!|REF!|NAME\?|VALUE!|N\/A|NUM!|NULL!)/i;
const NUM_TOKEN = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/;
const NAME_TOKEN = /^[A-Za-z_][A-Za-z0-9_.]*/;

export function tokenize(src) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) { i++; continue; }
    const rest = src.slice(i);
    let m;
    if (ch === '"') {
      let j = i + 1, s = '';
      for (;;) {
        if (j >= src.length) throw new FormulaSyntaxError('unterminated string');
        if (src[j] === '"') {
          if (src[j + 1] === '"') { s += '"'; j += 2; continue; }
          break;
        }
        s += src[j++];
      }
      out.push({ t: 'str', v: s });
      i = j + 1;
    } else if (ch === '#') {
      m = ERR_TOKEN.exec(rest);
      if (!m) throw new FormulaSyntaxError('bad error literal');
      out.push({ t: 'err', v: m[0].toUpperCase() });
      i += m[0].length;
    } else if ((m = NUM_TOKEN.exec(rest)) && !/^[A-Za-z_$']/.test(rest)) {
      // a digit-leading token is always a number (refs never start with a digit)
      out.push({ t: 'num', v: Number(m[0]) });
      i += m[0].length;
    } else if ((m = REF_TOKEN.exec(rest))) {
      out.push({ t: 'ref', v: m[0] });
      i += m[0].length;
    } else if ((m = NAME_TOKEN.exec(rest))) {
      out.push({ t: 'name', v: m[0] });
      i += m[0].length;
    } else if ((m = /^(<=|>=|<>|[=<>+\-*\/^&(),%])/.exec(rest))) {
      out.push({ t: 'op', v: m[0] });
      i += m[0].length;
    } else {
      throw new FormulaSyntaxError(`unexpected character "${ch}"`);
    }
  }
  return out;
}

// ---- parser -------------------------------------------------------------
// Precedence (low to high): comparison, &, + -, * /, ^, unary -, postfix %, primary.
// Unary minus binds tighter than ^ (as in Excel): -2^2 = 4.
export function parse(src) {
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const isOp = (v) => toks[p] && toks[p].t === 'op' && toks[p].v === v;
  const eat = (v) => {
    if (!isOp(v)) throw new FormulaSyntaxError(`expected "${v}"`);
    p++;
  };
  const bin = (next, ops) => () => {
    let left = next();
    while (peek() && peek().t === 'op' && ops.includes(peek().v)) {
      const op = toks[p++].v;
      left = { type: 'bin', op, l: left, r: next() };
    }
    return left;
  };
  const primary = () => {
    const tk = toks[p++];
    if (!tk) throw new FormulaSyntaxError('unexpected end');
    if (tk.t === 'num') return { type: 'num', v: tk.v };
    if (tk.t === 'str') return { type: 'str', v: tk.v };
    if (tk.t === 'err') return { type: 'err', v: tk.v };
    if (tk.t === 'ref') {
      if (tk.v.includes(':')) {
        const r = parseRange(tk.v);
        if (!r) throw new FormulaSyntaxError('bad range');
        return { type: 'range', sheet: r.sheet, range: r };
      }
      const r = parseRef(tk.v);
      if (!r) throw new FormulaSyntaxError('bad reference');
      return { type: 'ref', sheet: r.sheet, addr: r.addr, col: r.col, row: r.row };
    }
    if (tk.t === 'name') {
      if (isOp('(')) {
        p++;
        const args = [];
        if (!isOp(')')) {
          for (;;) {
            args.push(expr());
            if (isOp(',')) { p++; continue; }
            break;
          }
        }
        eat(')');
        return { type: 'call', name: tk.v.toUpperCase(), args };
      }
      const up = tk.v.toUpperCase();
      if (up === 'TRUE' || up === 'FALSE') return { type: 'bool', v: up === 'TRUE' };
      return { type: 'name', v: tk.v };
    }
    if (tk.t === 'op' && tk.v === '(') {
      const e = expr();
      eat(')');
      return e;
    }
    throw new FormulaSyntaxError(`unexpected "${tk.v}"`);
  };
  const unary = () => {
    if (isOp('-') || isOp('+')) {
      const op = toks[p++].v;
      return { type: 'unary', op, e: unary() };
    }
    let e = primary();
    while (isOp('%')) { p++; e = { type: 'percent', e }; }
    return e;
  };
  const pow = bin(unary, ['^']);
  const mul = bin(pow, ['*', '/']);
  const add = bin(mul, ['+', '-']);
  const cat = bin(add, ['&']);
  const cmp = bin(cat, ['=', '<>', '<', '>', '<=', '>=']);
  function expr() { return cmp(); }
  const ast = expr();
  if (p < toks.length) throw new FormulaSyntaxError(`unexpected "${toks[p].v}"`);
  return ast;
}

// Collect every reference in an AST: [{kind:'ref'|'range', sheet, ...}]
export function collectRefs(ast, out = []) {
  if (!ast || typeof ast !== 'object') return out;
  if (ast.type === 'ref') out.push({ kind: 'ref', sheet: ast.sheet, addr: ast.addr, col: ast.col, row: ast.row });
  else if (ast.type === 'range') out.push({ kind: 'range', sheet: ast.sheet, range: ast.range });
  else if (ast.type === 'bin') { collectRefs(ast.l, out); collectRefs(ast.r, out); }
  else if (ast.type === 'unary' || ast.type === 'percent') collectRefs(ast.e, out);
  else if (ast.type === 'call') ast.args.forEach((a) => collectRefs(a, out));
  return out;
}

// ---- evaluator ----------------------------------------------------------
// ctx: { cell(addr) -> value, range(rangeObj) -> value[] }  (empty cells are skipped in ranges)
export function evaluate(ast, ctx) {
  return ev(ast, ctx);
}

// "42", "-3.5e2" or "8%" typed as text -> number, otherwise null.
export function parseNumber(s) {
  const m = /^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*(%?)$/i.exec(s);
  if (!m) return null;
  return m[2] ? Number(m[1]) / 100 : Number(m[1]);
}

const num = (v) => {
  if (isErr(v)) return v;
  if (v === null || v === undefined) return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const s = String(v).trim();
  return parseNumber(s) ?? err('#VALUE!');
};

export function toText(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') return String(Number(v.toPrecision(15)));
  return String(v);
}

const fin = (n) => (Number.isFinite(n) ? n : err('#NUM!'));
const typeRank = (v) => (v === null ? 0 : typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2);

function compare(op, a, b) {
  if (a === null) a = typeof b === 'string' ? '' : typeof b === 'boolean' ? false : 0;
  if (b === null) b = typeof a === 'string' ? '' : typeof a === 'boolean' ? false : 0;
  let c;
  if (typeRank(a) !== typeRank(b)) c = typeRank(a) - typeRank(b);
  else if (typeof a === 'string') {
    const x = a.toLowerCase(), y = b.toLowerCase();
    c = x < y ? -1 : x > y ? 1 : 0;
  } else c = Number(a) - Number(b);
  switch (op) {
    case '=': return c === 0;
    case '<>': return c !== 0;
    case '<': return c < 0;
    case '>': return c > 0;
    case '<=': return c <= 0;
    default: return c >= 0;
  }
}

function ev(n, ctx) {
  switch (n.type) {
    case 'num': case 'str': case 'bool': return n.v;
    case 'err': return err(n.v);
    case 'name': return err('#NAME?');
    case 'ref': return n.sheet ? 0 : ctx.cell(n.addr); // cross-sheet refs are not evaluated
    case 'range': return err('#VALUE!'); // a bare range outside a function
    case 'unary': {
      const v = num(ev(n.e, ctx));
      if (isErr(v)) return v;
      return n.op === '-' ? -v : v;
    }
    case 'percent': {
      const v = num(ev(n.e, ctx));
      return isErr(v) ? v : v / 100;
    }
    case 'bin': {
      const l = ev(n.l, ctx);
      if (isErr(l)) return l;
      const r = ev(n.r, ctx);
      if (isErr(r)) return r;
      const op = n.op;
      if (op === '&') return toText(l) + toText(r);
      if (['=', '<>', '<', '>', '<=', '>='].includes(op)) return compare(op, l, r);
      const a = num(l);
      if (isErr(a)) return a;
      const b = num(r);
      if (isErr(b)) return b;
      if (op === '+') return fin(a + b);
      if (op === '-') return fin(a - b);
      if (op === '*') return fin(a * b);
      if (op === '/') return b === 0 ? err('#DIV/0!') : fin(a / b);
      return fin(Math.pow(a, b));
    }
    case 'call': return call(n, ctx);
  }
  return err('#VALUE!');
}

// Flatten args for aggregate functions. Returns {nums, error}
function gather(args, ctx, { countOnly = false } = {}) {
  const nums = [];
  for (const a of args) {
    if (a.type === 'range') {
      if (a.sheet) continue;
      for (const v of ctx.range(a.range)) {
        if (isErr(v)) { if (countOnly) continue; return { error: v }; }
        if (typeof v === 'number') nums.push(v);
      }
    } else if (a.type === 'ref') {
      const v = a.sheet ? 0 : ctx.cell(a.addr);
      if (isErr(v)) { if (countOnly) continue; return { error: v }; }
      if (typeof v === 'number') nums.push(v);
    } else {
      const v = ev(a, ctx);
      if (isErr(v)) { if (countOnly) continue; return { error: v }; }
      const x = num(v);
      if (isErr(x)) { if (countOnly) continue; return { error: x }; }
      nums.push(x);
    }
  }
  return { nums };
}

function toBool(v) {
  if (isErr(v)) return v;
  if (v === null) return false;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  const s = String(v).trim().toUpperCase();
  if (s === 'TRUE') return true;
  if (s === 'FALSE') return false;
  return err('#VALUE!');
}

const roundHalfAway = (x, d) => {
  const f = Math.pow(10, d);
  // toPrecision(15) strips binary noise (267.49999999999994 -> 267.5) without a fudge that misrounds 0.49999999999
  return (Math.sign(x) * Math.round(Number((Math.abs(x) * f).toPrecision(15)))) / f;
};

export const FUNCTIONS = ['SUM', 'AVERAGE', 'MIN', 'MAX', 'COUNT', 'IF', 'ROUND', 'ABS', 'IFERROR'];

function call(n, ctx) {
  const { name, args } = n;
  if (!FUNCTIONS.includes(name)) return err('#NAME?');
  switch (name) {
    case 'IF': {
      if (args.length < 2 || args.length > 3) return err('#VALUE!');
      const c = toBool(ev(args[0], ctx));
      if (isErr(c)) return c;
      if (c) return ev(args[1], ctx);
      return args[2] ? ev(args[2], ctx) : false;
    }
    case 'IFERROR': {
      if (args.length !== 2) return err('#VALUE!');
      const v = ev(args[0], ctx);
      return isErr(v) ? ev(args[1], ctx) : v;
    }
    case 'ROUND': {
      if (args.length < 1 || args.length > 2) return err('#VALUE!');
      const x = num(ev(args[0], ctx));
      if (isErr(x)) return x;
      const d = args[1] ? num(ev(args[1], ctx)) : 0;
      if (isErr(d)) return d;
      return fin(roundHalfAway(x, Math.trunc(d)));
    }
    case 'ABS': {
      if (args.length !== 1) return err('#VALUE!');
      const x = num(ev(args[0], ctx));
      return isErr(x) ? x : Math.abs(x);
    }
    case 'COUNT': {
      return gather(args, ctx, { countOnly: true }).nums.length;
    }
  }
  const g = gather(args, ctx);
  if (g.error) return g.error;
  const xs = g.nums;
  switch (name) {
    case 'SUM': return fin(xs.reduce((a, b) => a + b, 0));
    case 'AVERAGE': return xs.length ? fin(xs.reduce((a, b) => a + b, 0) / xs.length) : err('#DIV/0!');
    case 'MIN': return xs.length ? Math.min(...xs) : 0;
    default: return xs.length ? Math.max(...xs) : 0;
  }
}

// Convenience: compile and run a formula source (without the leading "=").
export function evalFormula(src, ctx) {
  let ast;
  try { ast = parse(src); } catch (e) {
    if (e instanceof FormulaSyntaxError) return err('#ERROR!');
    throw e;
  }
  return evaluate(ast, ctx);
}
