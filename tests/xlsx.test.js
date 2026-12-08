import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readXlsx, listZip, parseSheet, parseSharedStrings, unescapeXml } from '../docs/js/xlsx.js';
import { encodeState, decodeState, toBase64Url, fromBase64Url } from '../docs/js/share.js';
import { Graph } from '../docs/js/graph.js';

const fixture = readFileSync(fileURLToPath(new URL('./fixture.xlsx', import.meta.url)));

test('zip directory lists the expected parts', () => {
  const zip = listZip(fixture);
  assert.ok(zip.entries.has('xl/worksheets/sheet1.xml'));
  assert.ok(zip.entries.has('xl/sharedStrings.xml'));
});

test('readXlsx reads numbers', async () => {
  const { cells } = await readXlsx(fixture);
  assert.equal(cells.get('A1'), '10');
  assert.equal(cells.get('A2'), '20.5');
});

test('readXlsx reads formulas with XML unescaping', async () => {
  const { cells } = await readXlsx(fixture);
  assert.equal(cells.get('A3'), '=SUM(A1:A2)');
  assert.equal(cells.get('A4'), '=IF(A1>5,"big","small")');
});

test('readXlsx reads shared strings (including rich text and entities)', async () => {
  const { cells } = await readXlsx(fixture);
  assert.equal(cells.get('B1'), 'Total & more');
  assert.equal(cells.get('B2'), 'Rich text');
});

test('readXlsx reads inline strings and booleans', async () => {
  const { cells } = await readXlsx(fixture);
  assert.equal(cells.get('B3'), 'inline');
  assert.equal(cells.get('B4'), '=TRUE');
});

test('shared formulas fall back to cached values and are counted', async () => {
  const { cells, skipped } = await readXlsx(fixture);
  assert.equal(skipped, 2);
  assert.equal(cells.get('A5'), '20');
  assert.equal(cells.get('A6'), '41');
});

test('empty styled cells are ignored', async () => {
  const { cells } = await readXlsx(fixture);
  assert.equal(cells.has('C4'), false);
});

test('an xlsx loads into a working graph', async () => {
  const { cells } = await readXlsx(fixture);
  const graph = new Graph(cells);
  assert.equal(graph.get('A3').value, 30.5);
  assert.equal(graph.get('A4').value, 'big');
});

test('non-zip input is rejected', async () => {
  await assert.rejects(() => readXlsx(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24])), /Not a zip/);
});

test('parseSheet and parseSharedStrings work on raw XML', () => {
  const shared = parseSharedStrings('<sst><si><t>a</t></si><si><t xml:space="preserve"> b </t></si></sst>');
  assert.deepEqual(shared, ['a', ' b ']);
  const { cells } = parseSheet('<sheetData><c r="a1" t="s"><v>1</v></c><c r="B1"><f>1+1</f><v>2</v></c></sheetData>', shared);
  assert.equal(cells.get('A1'), ' b ');
  assert.equal(cells.get('B1'), '=1+1');
});

test('unescapeXml handles named and numeric entities', () => {
  assert.equal(unescapeXml('&lt;a&gt; &amp; &#65;&#x42; &quot;&apos;'), '<a> & AB "\'');
});

test('share: encode/decode round trip with unicode', async () => {
  const text = 'A1: =SUM(B1:B3)\nB1: café ☃\nB2: 42';
  const enc = await encodeState(text);
  assert.match(enc, /^[A-Za-z0-9_-]+$/);
  assert.equal(await decodeState(enc), text);
});

test('share: base64url has no padding or unsafe chars', () => {
  const bytes = new Uint8Array([251, 255, 254, 253]);
  const s = toBase64Url(bytes);
  assert.ok(!/[+/=]/.test(s));
  assert.deepEqual([...fromBase64Url(s)], [...bytes]);
});

test('share: compression actually shortens repetitive text', async () => {
  const text = Array.from({ length: 60 }, (_, i) => `A${i + 1}: =SUM(B${i + 1}:C${i + 1})`).join('\n');
  assert.ok((await encodeState(text)).length < text.length / 2);
});

import { fallbackSheetOrder, MAX_PART } from '../docs/js/xlsx.js';
import { inflateCapped, TooLargeError } from '../docs/js/share.js';

const order = readFileSync(fileURLToPath(new URL('./fixture_order.xlsx', import.meta.url)));

test('shared strings: self-closing <si/> keeps indexes aligned', () => {
  assert.deepEqual(parseSharedStrings('<sst><si><t>a</t></si><si/><si><t>c</t></si></sst>'), ['a', '', 'c']);
});

test('shared strings: phonetic runs are ignored', async () => {
  assert.deepEqual(parseSharedStrings('<sst><si><r><t>c</t></r><rPh sb="0" eb="1"><t>zz</t></rPh></si></sst>'), ['c']);
});

test('error and boolean cached values become formulas', async () => {
  const { cells } = await readXlsx(fixture);
  assert.equal(cells.get('A7'), '=#DIV/0!');
  assert.equal(cells.get('B7'), '=FALSE');
  const g = new Graph(cells);
  assert.equal(g.get('A7').error, true);
  assert.equal(g.get('B7').value, false);
});

test('unknown cached error codes degrade to #N/A', () => {
  const { cells } = parseSheet('<sheetData><c r="A1" t="e"><v>#GETTING_DATA</v></c></sheetData>', []);
  assert.equal(cells.get('A1'), '=#N/A');
});

test('the real first sheet comes from workbook.xml and its rels', async () => {
  const { cells } = await readXlsx(order);
  assert.equal(cells.get('A1'), '99');
  assert.equal(cells.get('B1'), 'c');
  assert.equal(cells.has('C1'), false);
});

test('empty shared string cells are dropped', async () => {
  const { cells } = await readXlsx(order);
  assert.equal(cells.has('C1') && cells.get('C1') !== '', false);
});

test('fallback sheet order is numeric (sheet2 before sheet10)', () => {
  const names = ['xl/worksheets/sheet10.xml', 'xl/worksheets/sheet2.xml', 'xl/worksheets/sheet1.xml', 'xl/other.xml'];
  assert.deepEqual(fallbackSheetOrder(names), ['xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml', 'xl/worksheets/sheet10.xml']);
});

test('parseSheet stops at the cell cap and reports truncation', () => {
  const xml = '<sheetData>' + Array.from({ length: 20 }, (_, i) => `<c r="A${i + 1}"><v>${i}</v></c>`).join('') + '</sheetData>';
  const r = parseSheet(xml, [], 5);
  assert.equal(r.cells.size, 5);
  assert.equal(r.truncated, true);
  assert.equal(parseSheet(xml, [], 50).truncated, false);
});

test('inflateCapped aborts past the cap and passes small data', async () => {
  const big = new Uint8Array(3_000_000).fill(97);
  const zipped = new Uint8Array(await new Response(new Blob([big]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
  assert.ok(zipped.length < 20000);
  await assert.rejects(() => inflateCapped(zipped, 1_000_000), TooLargeError);
  assert.equal((await inflateCapped(zipped, 4_000_000)).length, 3_000_000);
  assert.equal(MAX_PART, 20 * 1024 * 1024);
});

test('share: decodeState refuses a link that inflates past 1 MB', async () => {
  const bomb = await encodeState('A1: ' + 'x'.repeat(1_500_000));
  await assert.rejects(() => decodeState(bomb), TooLargeError);
  assert.equal((await decodeState(await encodeState('A1: 1'))), 'A1: 1');
});
