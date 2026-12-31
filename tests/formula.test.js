import test from 'node:test';
import assert from 'node:assert/strict';
import { parse, tokenize, evaluate, evalFormula, isErr, collectRefs, FormulaSyntaxError } from '../docs/js/formula.js';
import { inRange, parseAddr } from '../docs/js/refs.js';

const sheet = { A1: 10, A2: 20, A3: 30, B1: 'hi', B2: 0, C1: true };
const ctx = {
  cell: (a) => (a in sheet ? sheet[a] : null),
  range: (r) => Object.entries(sheet).filter(([a]) => { const p = parseAddr(a); return inRange(p.col, p.row, r); }).map(([, v]) => v),
};
const run = (s) => evalFormula(s, ctx);
const code = (v) => (isErr(v) ? v.code : v);

test('tokenizer splits numbers, refs, operators', () => {
  const t = tokenize('A1+2.5*SUM(B1:B2)');
  assert.deepEqual(t.map((x) => x.t), ['ref', 'op', 'num', 'op', 'name', 'op', 'ref', 'op']);
});

test('tokenizer treats LOG10( as a function, not a ref', () => {
  assert.equal(tokenize('LOG10(1)')[0].t, 'name');
});

test('tokenizer handles escaped quotes in strings', () => {
  assert.equal(tokenize('"a""b"')[0].v, 'a"b');
});

test('arithmetic respects precedence', () => {
  assert.equal(run('1+2*3'), 7);
  assert.equal(run('(1+2)*3'), 9);
  assert.equal(run('10-4-3'), 3);
  assert.equal(run('2*3+4*5'), 26);
});

test('power is left-associative and binds tighter than * ', () => {
  assert.equal(run('2^3^2'), 64);
  assert.equal(run('2*3^2'), 18);
});

test('unary minus binds tighter than power (Excel rule)', () => {
  assert.equal(run('-2^2'), 4);
  assert.equal(run('--3'), 3);
  assert.equal(run('5+-2'), 3);
});

test('concatenation sits below addition', () => {
  assert.equal(run('1+2&"x"'), '3x');
  assert.equal(run('"a"&"b"&1'), 'ab1');
});

test('comparison sits below concatenation', () => {
  assert.equal(run('"a"&"b"="ab"'), true);
  assert.equal(run('1<2'), true);
  assert.equal(run('2<=1'), false);
  assert.equal(run('1<>2'), true);
  assert.equal(run('"A"="a"'), true);
});

test('cell references read the context', () => {
  assert.equal(run('A1+A2'), 30);
  assert.equal(run('$A$3/A1'), 3);
  assert.equal(run('Z9+1'), 1); // empty cell is 0
});

test('SUM, AVERAGE, MIN, MAX, COUNT over ranges', () => {
  assert.equal(run('SUM(A1:A3)'), 60);
  assert.equal(run('AVERAGE(A1:A3)'), 20);
  assert.equal(run('MIN(A1:A3)'), 10);
  assert.equal(run('MAX(A1:A3, 99)'), 99);
  assert.equal(run('COUNT(A1:A3, B1)'), 3);
});

test('SUM ignores text in ranges but coerces direct arguments', () => {
  assert.equal(run('SUM(A1:B1)'), 10);
  assert.equal(run('SUM("5", 1)'), 6);
  assert.equal(code(run('SUM("x")')), '#VALUE!');
});

test('IF is lazy', () => {
  assert.equal(run('IF(A1>5,"big","small")'), 'big');
  assert.equal(run('IF(1>2,1/0,7)'), 7);
  assert.equal(run('IF(0,1)'), false);
});

test('ROUND rounds half away from zero', () => {
  assert.equal(run('ROUND(2.5,0)'), 3);
  assert.equal(run('ROUND(-2.5,0)'), -3);
  assert.equal(run('ROUND(2.675,2)'), 2.68);
  assert.equal(run('ROUND(1234,-2)'), 1200);
});

test('ABS works', () => {
  assert.equal(run('ABS(-4.5)'), 4.5);
});

test('IFERROR swallows errors and keeps good values', () => {
  assert.equal(run('IFERROR(1/0,"oops")'), 'oops');
  assert.equal(run('IFERROR(5,"oops")'), 5);
});

test('division by zero gives #DIV/0!', () => {
  assert.equal(code(run('1/0')), '#DIV/0!');
  assert.equal(code(run('A1/B2')), '#DIV/0!');
});

test('unknown function and unknown name give #NAME?', () => {
  assert.equal(code(run('FOO(1)')), '#NAME?');
  assert.equal(code(run('bar+1')), '#NAME?');
});

test('errors propagate through operators and functions', () => {
  assert.equal(code(run('1+1/0')), '#DIV/0!');
  assert.equal(code(run('SUM(1,1/0)')), '#DIV/0!');
  assert.equal(code(run('-(1/0)')), '#DIV/0!');
  assert.equal(code(run('ROUND(1/0,1)')), '#DIV/0!');
  assert.equal(code(run('"a"&(1/0)')), '#DIV/0!');
});

test('error literals evaluate to themselves', () => {
  assert.equal(code(run('A1+#REF!')), '#REF!');
  assert.equal(code(run('#N/A')), '#N/A');
});

test('AVERAGE of nothing is #DIV/0!', () => {
  assert.equal(code(run('AVERAGE(Q1:Q3)')), '#DIV/0!');
});

test('text that is not a number gives #VALUE! in arithmetic', () => {
  assert.equal(code(run('B1+1')), '#VALUE!');
  assert.equal(run('"3"+1'), 4);
});

test('syntax errors become #ERROR! and parse throws a typed error', () => {
  assert.equal(code(run('1+')), '#ERROR!');
  assert.equal(code(run('(1+2')), '#ERROR!');
  assert.throws(() => parse('1 2'), FormulaSyntaxError);
});

test('collectRefs finds refs, ranges and cross-sheet refs', () => {
  const refs = collectRefs(parse('SUM(A1:A3)+B2+Other!C4'));
  assert.deepEqual(refs.map((r) => r.kind), ['range', 'ref', 'ref']);
  assert.equal(refs[2].sheet, 'Other');
});

test('cross-sheet refs are not evaluated (read as 0)', () => {
  assert.equal(run('Other!A1+5'), 5);
});

test('wrong argument counts are #VALUE!', () => {
  assert.equal(code(run('ABS(1,2)')), '#VALUE!');
  assert.equal(code(run('IF(1)')), '#VALUE!');
});

test('evaluate accepts a prebuilt AST', () => {
  assert.equal(evaluate(parse('A1*2'), ctx), 20);
});

test('ROUND does not misround values just under a half', () => {
  assert.equal(run('ROUND(0.49999999999,0)'), 0);
  assert.equal(run('ROUND(1.005,2)'), 1.01);
  assert.equal(run('ROUND(-0.49999999999,0)'), -0);
  assert.equal(run('ROUND(0.5,0)'), 1);
});

test('percent is a postfix operator that binds tighter than everything else', () => {
  assert.equal(run('8%'), 0.08);
  assert.equal(run('A1*5%'), 0.5);
  assert.equal(run('A2%'), 0.2);
  assert.equal(run('(A1+A2)%'), 0.3);
  assert.equal(run('-50%'), -0.5);
  assert.equal(run('4^50%'), 2);
  assert.equal(run('100%%'), 0.01);
  assert.equal(run('SUM(A1:A3)*10%'), 6);
});

test('percent passes errors through, rejects words and still needs an operand', () => {
  assert.equal(code(run('(1/0)%')), '#DIV/0!');
  assert.equal(code(run('B1%')), '#VALUE!');
  assert.equal(code(run('%5')), '#ERROR!');
  assert.equal(code(run('5%5')), '#ERROR!');
  assert.equal(run('"5%"*2'), 0.1);
});

test('collectRefs looks inside a percent', () => {
  assert.deepEqual(collectRefs(parse('A1%*2')).map((r) => r.addr), ['A1']);
});
