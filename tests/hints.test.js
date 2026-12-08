import test from 'node:test';
import assert from 'node:assert/strict';
import { Graph } from '../docs/js/graph.js';
import { parseText } from '../docs/js/text.js';
import { PRESETS } from '../docs/js/presets.js';
import { shiftFormula, findProblemTarget, suggestFix } from '../docs/js/hints.js';

const broken = () => new Graph(parseText(PRESETS.broken.text));

test('shiftFormula moves relative columns and keeps absolute ones', () => {
  assert.equal(shiftFormula('=C4-C5', 1), '=D4-D5');
  assert.equal(shiftFormula('=$A1+B$2+SUM(C1:C3)', 2), '=$A1+D$2+SUM(E1:E3)');
  assert.equal(shiftFormula('=A1', -1), null);
  assert.equal(shiftFormula('=LOG10(A1)', 1), '=LOG10(B1)');
});

test('hint for #DIV/0! wraps in IFERROR', () => {
  assert.equal(suggestFix(broken(), 'B7').text, '=IFERROR(B5/B6,0)');
});

test('hint for #REF! copies the pattern from a neighbour', () => {
  assert.equal(suggestFix(broken(), 'D8').text, '=D4-D5');
});

test('hint for a cycle points outside the loop', () => {
  assert.equal(suggestFix(broken(), 'F9').text, '=F8*0.1');
});

test('hint returns null for healthy cells', () => {
  assert.equal(suggestFix(broken(), 'B2'), null);
});

test('findProblemTarget follows an inherited error to its source', () => {
  const g = broken();
  assert.equal(g.get('F7').origin, false);
  assert.equal(findProblemTarget(g, 'F7'), 'B7');
  assert.equal(findProblemTarget(g, 'B7'), 'B7');
  assert.equal(findProblemTarget(g, null), 'B7');
});

test('applying every hint fixes the whole city', () => {
  const g = broken();
  for (let i = 0; i < 6 && g.problems().count; i++) {
    const t = findProblemTarget(g, null);
    g.setCell(t, suggestFix(g, t).text);
  }
  assert.equal(g.problems().count, 0);
});

test('findProblemTarget is null when nothing is broken', () => {
  assert.equal(findProblemTarget(new Graph(parseText(PRESETS.invoice.text)), 'D9'), null);
});
