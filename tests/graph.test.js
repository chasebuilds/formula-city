import test from 'node:test';
import assert from 'node:assert/strict';
import { Graph, classify } from '../docs/js/graph.js';
import { parseText, toText } from '../docs/js/text.js';
import { PRESETS } from '../docs/js/presets.js';

const g = (text) => new Graph(parseText(text));
const val = (graph, a) => { const v = graph.get(a).value; return v && v.code ? v.code : v; };

test('classify tells formulas, numbers and text apart', () => {
  assert.equal(classify('=A1+1').kind, 'formula');
  assert.equal(classify('-3.5e2').kind, 'number');
  assert.equal(classify('hello').kind, 'text');
  assert.equal(classify('   '), null);
  assert.equal(classify('=').kind, 'text');
});

test('values calculate through a chain', () => {
  const graph = g('A1: 2\nA2: =A1*3\nA3: =A2+A1');
  assert.equal(val(graph, 'A3'), 8);
});

test('topological order puts precedents first', () => {
  const graph = g('C1: =B1+1\nB1: =A1+1\nA1: 1');
  const o = graph.order;
  assert.ok(o.indexOf('A1') < o.indexOf('B1'));
  assert.ok(o.indexOf('B1') < o.indexOf('C1'));
});

test('ranges depend on existing cells only', () => {
  const graph = g('A1: 1\nA3: 3\nB1: =SUM(A1:A9)');
  assert.deepEqual([...graph.get('B1').deps].sort(), ['A1', 'A3']);
  assert.equal(val(graph, 'B1'), 4);
});

test('upstream and downstream closures are transitive', () => {
  const graph = g('A1: 1\nB1: =A1\nC1: =B1\nD1: =C1\nZ1: 5');
  assert.deepEqual([...graph.upstream('D1')].sort(), ['A1', 'B1', 'C1']);
  assert.deepEqual([...graph.downstream('A1')].sort(), ['B1', 'C1', 'D1']);
  assert.equal(graph.upstream('Z1').size, 0);
  assert.equal(graph.downstream('Z1').size, 0);
});

test('closures do not include the cell itself', () => {
  const graph = g('A1: 1\nB1: =A1');
  assert.ok(!graph.downstream('A1').has('A1'));
});

test('a two-cell cycle marks both cells #CIRC!', () => {
  const graph = g('A1: =B1\nB1: =A1');
  assert.equal(val(graph, 'A1'), '#CIRC!');
  assert.equal(val(graph, 'B1'), '#CIRC!');
  assert.equal(graph.cycles.length, 1);
});

test('a self reference is a cycle', () => {
  const graph = g('A1: =A1+1');
  assert.equal(val(graph, 'A1'), '#CIRC!');
  assert.equal(graph.get('A1').cyclic, true);
});

test('a long cycle marks every member, and downstream inherits', () => {
  const graph = g('A1: =C1\nB1: =A1\nC1: =B1\nD1: =C1+1\nE1: 5');
  for (const a of ['A1', 'B1', 'C1']) assert.equal(val(graph, a), '#CIRC!');
  assert.equal(val(graph, 'D1'), '#CIRC!');
  assert.equal(graph.get('D1').cyclic, false);
  assert.equal(graph.get('D1').origin, false);
  assert.equal(graph.get('E1').error, false);
});

test('cycle detection survives a very long chain (no stack overflow)', () => {
  const lines = ['A1: 1'];
  for (let r = 2; r <= 3000; r++) lines.push(`A${r}: =A${r - 1}+1`);
  const graph = g(lines.join('\n'));
  assert.equal(val(graph, 'A3000'), 3000);
});

test('origin vs inherited errors', () => {
  const graph = g('A1: 0\nB1: =1/A1\nC1: =B1+1\nD1: =C1*2');
  assert.equal(graph.get('B1').origin, true);
  assert.equal(graph.get('C1').origin, false);
  assert.equal(graph.get('C1').error, true);
  assert.equal(graph.get('D1').error, true);
});

test('setCell recalculates and heals errors', () => {
  const graph = g('A1: 0\nB1: =1/A1\nC1: =B1+1');
  assert.equal(val(graph, 'C1'), '#DIV/0!');
  graph.setCell('A1', '4');
  assert.equal(val(graph, 'B1'), 0.25);
  assert.equal(val(graph, 'C1'), 1.25);
  assert.equal(graph.get('C1').error, false);
});

test('setCell with empty text removes the cell and its edges', () => {
  const graph = g('A1: 1\nB1: =A1');
  graph.setCell('A1', '');
  assert.equal(graph.has('A1'), false);
  assert.equal(graph.get('B1').deps.size, 0);
  assert.equal(val(graph, 'B1'), 0);
});

test('breaking a cycle clears #CIRC!', () => {
  const graph = g('A1: =B1\nB1: =A1');
  graph.setCell('B1', '7');
  assert.equal(val(graph, 'A1'), 7);
  assert.equal(graph.cycles.length, 0);
});

test('cross-sheet refs are recorded as externals, not edges', () => {
  const graph = g("A1: =Other!B2+1\nB1: =SUM('Data 2'!A1:A3)");
  assert.equal(graph.get('A1').deps.size, 0);
  assert.equal(graph.get('A1').externals[0].sheet, 'Other');
  assert.equal(graph.get('B1').externals[0].sheet, 'Data 2');
  assert.equal(val(graph, 'A1'), 1);
});

test('syntax errors become #ERROR! origin cells', () => {
  const graph = g('A1: =1+');
  assert.equal(val(graph, 'A1'), '#ERROR!');
  assert.equal(graph.get('A1').origin, true);
});

test('downstreamDistances gives wave distances', () => {
  const graph = g('A1: 1\nB1: =A1\nC1: =B1\nD1: =A1+C1');
  const d = graph.downstreamDistances('A1');
  assert.equal(d.get('A1'), 0);
  assert.equal(d.get('B1'), 1);
  assert.equal(d.get('C1'), 2);
  assert.equal(d.get('D1'), 1);
});

test('parseText / toText round trip and skip junk lines', () => {
  const cells = parseText('b2: 42\nnonsense\nA1: =SUM(B1:B3)\n:bad\nC3:\n');
  assert.equal(cells.size, 2);
  assert.equal(toText(cells), 'A1: =SUM(B1:B3)\nB2: 42');
  assert.deepEqual([...parseText(toText(cells))], [...cells].sort((a, b) => (a[0] < b[0] ? -1 : 1)));
});

test('parseText keeps colons inside values', () => {
  assert.equal(parseText('A1: note: hello').get('A1'), 'note: hello');
});

test('preset: coffee shop is clean and about 40 cells', () => {
  const graph = g(PRESETS.coffee.text);
  assert.ok(graph.cells.size >= 40 && graph.cells.size <= 50);
  assert.equal(graph.problems().count, 0);
  assert.equal(val(graph, 'E2'), 59100);
});

test('preset: invoice is clean and totals correctly', () => {
  const graph = g(PRESETS.invoice.text);
  assert.equal(graph.problems().count, 0);
  assert.equal(val(graph, 'D6'), 12 * 3.5 + 8 * 4.75 + 20 * 2.8 + 3 * 28);
});

test('preset: broken forecast has exactly 3 problems (DIV/0, REF, CIRC)', () => {
  const graph = g(PRESETS.broken.text);
  const p = graph.problems();
  assert.equal(p.count, 3);
  assert.deepEqual(p.list.map((x) => x.code).sort(), ['#CIRC!', '#DIV/0!', '#REF!']);
});

test('preset: fixing the broken forecast reaches zero problems', () => {
  const graph = g(PRESETS.broken.text);
  graph.setCell('B6', '800');
  graph.setCell('D8', '=D4-D5');
  assert.equal(graph.problems().count, 1);
  graph.setCell('F9', '=F8*0.1');
  assert.equal(graph.problems().count, 0);
  assert.equal(graph.get('F10').error, false);
});

test('range lookups work for dense and very sparse ranges', () => {
  const dense = g('A1: 1\nA2: 2\nA3: 3\nB1: =SUM(A1:A3)');
  assert.equal(val(dense, 'B1'), 6);
  const sparse = g('A1: 1\nA5000: 4\nB1: =SUM(A1:A1048576)');
  assert.equal(val(sparse, 'B1'), 5);
  assert.deepEqual([...sparse.get('B1').deps].sort(), ['A1', 'A5000']);
});

test('rangeCells returns only cells inside the rectangle', () => {
  const graph = g('A1: 1\nB2: 2\nC3: 3\nD4: 4\nE1: 0');
  const got = graph.rangeCells({ c1: 2, r1: 2, c2: 3, r2: 3 }).map((c) => c.addr).sort();
  assert.deepEqual(got, ['B2', 'C3']);
});

test('cycle problems point at the first cell by position', () => {
  const graph = g('B2: =A1\nA1: =B2');
  assert.equal(graph.problems().list[0].addr, 'A1');
});

test('a cell typed as a percent is a number and recalculates its dependents', () => {
  assert.deepEqual(classify('8%'), { kind: 'number', value: 0.08 });
  assert.equal(classify('12.5 %').value, 0.125);
  assert.equal(classify('%').kind, 'text');
  assert.equal(classify('8%off').kind, 'text');
  const graph = g('A1: 200\nA2: 8%\nA3: =A1*A2\nA4: =A2%');
  assert.equal(val(graph, 'A3'), 16);
  assert.ok(Math.abs(val(graph, 'A4') - 0.0008) < 1e-12);
  graph.setCell('A2', '10%');
  assert.equal(val(graph, 'A3'), 20);
});

test('the invoice preset still totals the same with percent cells', () => {
  const graph = new Graph(parseText(PRESETS.invoice.text));
  assert.equal(val(graph, 'D9'), 213.84);
});
