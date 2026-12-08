import test from 'node:test';
import assert from 'node:assert/strict';
import { colToNum, numToCol, parseRef, parseAddr, parseRange, expandRange, makeAddr, rangeSize } from '../docs/js/refs.js';

test('colToNum / numToCol round trip', () => {
  assert.equal(colToNum('A'), 1);
  assert.equal(colToNum('Z'), 26);
  assert.equal(colToNum('AA'), 27);
  assert.equal(colToNum('XFD'), 16384);
  for (const n of [1, 26, 27, 52, 53, 702, 703, 16384]) assert.equal(colToNum(numToCol(n)), n);
});

test('parseRef reads plain and lowercase refs', () => {
  assert.deepEqual(parseRef('B2'), { sheet: null, col: 2, row: 2, absCol: false, absRow: false, addr: 'B2' });
  assert.equal(parseRef('c10').addr, 'C10');
});

test('parseRef handles absolute markers', () => {
  const r = parseRef('$A$1');
  assert.equal(r.absCol, true);
  assert.equal(r.absRow, true);
  assert.equal(r.addr, 'A1');
  const m = parseRef('B$3');
  assert.equal(m.absCol, false);
  assert.equal(m.absRow, true);
});

test('parseRef keeps sheet names (plain and quoted)', () => {
  assert.equal(parseRef('Sheet2!A1').sheet, 'Sheet2');
  assert.equal(parseRef("'My Sheet'!B4").sheet, 'My Sheet');
  assert.equal(parseRef("'It''s'!B4").sheet, "It's");
});

test('parseRef rejects junk and out-of-range cells', () => {
  for (const s of ['', 'A', '12', 'A0', 'AAAA1', 'XFE1', 'A1048577', 'A-1', 'SUM(']) assert.equal(parseRef(s), null, s);
});

test('parseAddr refuses cross-sheet refs', () => {
  assert.deepEqual(parseAddr('C3'), { col: 3, row: 3 });
  assert.equal(parseAddr('S!C3'), null);
});

test('parseRange normalizes corners', () => {
  assert.deepEqual(parseRange('C3:A1'), { sheet: null, c1: 1, r1: 1, c2: 3, r2: 3 });
  assert.equal(parseRange('S2!A1:B2').sheet, 'S2');
  assert.equal(parseRange('A1'), null);
});

test('expandRange lists cells row-major', () => {
  assert.deepEqual(expandRange('A1:B2'), ['A1', 'B1', 'A2', 'B2']);
  assert.equal(expandRange('A1:C3').length, 9);
  assert.deepEqual(expandRange('B2:B2'), ['B2']);
});

test('expandRange refuses huge ranges', () => {
  assert.throws(() => expandRange('A1:ZZ99999'), RangeError);
  assert.equal(rangeSize(parseRange('A1:C3')), 9);
});

test('makeAddr builds addresses', () => {
  assert.equal(makeAddr(28, 7), 'AB7');
});
