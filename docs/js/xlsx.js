// Minimal .xlsx reader: zip central directory + DecompressionStream, first sheet only.
import { inflateCapped } from './share.js';
import { MAX_CELLS } from './text.js';

export const MAX_PART = 20 * 1024 * 1024;

const u16 = (d, o) => d.getUint16(o, true);
const u32 = (d, o) => d.getUint32(o, true);

export function listZip(buf) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
    if (u32(dv, i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Not a zip file');
  const count = u16(dv, eocd + 10);
  let p = u32(dv, eocd + 16);
  const entries = new Map();
  const dec = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (u32(dv, p) !== 0x02014b50) throw new Error('Corrupt zip directory');
    const method = u16(dv, p + 10);
    const csize = u32(dv, p + 20);
    const usize = u32(dv, p + 24);
    const nlen = u16(dv, p + 28), elen = u16(dv, p + 30), clen = u16(dv, p + 32);
    const lho = u32(dv, p + 42);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nlen));
    entries.set(name, { name, method, csize, usize, lho });
    p += 46 + nlen + elen + clen;
  }
  return { bytes, dv, entries };
}

export async function readEntry(zip, name, max = MAX_PART) {
  const e = zip.entries.get(name);
  if (!e) return null;
  if (e.usize > max) throw new Error('Entry too large');
  const { bytes, dv } = zip;
  if (u32(dv, e.lho) !== 0x04034b50) throw new Error('Corrupt local header');
  const start = e.lho + 30 + u16(dv, e.lho + 26) + u16(dv, e.lho + 28);
  const raw = bytes.subarray(start, start + e.csize);
  if (e.method === 0) return new TextDecoder().decode(raw);
  if (e.method !== 8) throw new Error(`Unsupported zip method ${e.method}`);
  return new TextDecoder().decode(await inflateCapped(raw, max));
}

export function unescapeXml(s) {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function textOf(xml) {
  let s = '';
  for (const m of xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) s += m[1];
  return unescapeXml(s);
}

export function parseSharedStrings(xml) {
  if (!xml) return [];
  return [...xml.matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)].map((m) => (m[1] === undefined ? '' : textOf(m[1])));
}

const ERR_CODES = /^#(DIV\/0!|REF!|NAME\?|VALUE!|N\/A|NUM!|NULL!)$/i;

// A cached value with no formula: booleans and errors become formulas so the engine keeps their type.
function cachedRaw(t, v, shared, body) {
  if (t === 's') return v ? shared[Number(v[1])] ?? '' : null;
  if (t === 'inlineStr') return textOf(body);
  if (t === 'b') return v ? (v[1].trim() === '1' ? '=TRUE' : '=FALSE') : null;
  if (t === 'e') return v ? '=' + (ERR_CODES.test(unescapeXml(v[1]).trim()) ? unescapeXml(v[1]).trim().toUpperCase() : '#N/A') : null;
  return v ? unescapeXml(v[1]) : null;
}

export function parseSheet(xml, shared, maxCells = MAX_CELLS) {
  const cells = new Map();
  let skipped = 0, truncated = false;
  for (const m of xml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const attrs = m[1], body = m[2] ?? '';
    const r = /\br="([A-Za-z]+\d+)"/.exec(attrs);
    if (!r) continue;
    const t = (/\bt="([^"]*)"/.exec(attrs) || [])[1];
    const f = /<f\b([^>]*?)(?:\/>|>([\s\S]*?)<\/f>)/.exec(body);
    const v = /<v>([\s\S]*?)<\/v>/.exec(body);
    const cached = cachedRaw(t, v, shared, body);
    let raw = null;
    if (f) {
      const text = f[2] ? unescapeXml(f[2]).trim() : '';
      const special = /\bt="(shared|array)"/.test(f[1]);
      if (text && !special) raw = '=' + text;
      else { if (special) skipped++; raw = cached; }
    } else raw = cached;
    if (raw === null || String(raw).trim() === '') continue;
    if (cells.size >= maxCells) { truncated = true; break; }
    cells.set(r[1].toUpperCase(), String(raw));
  }
  return { cells, skipped, truncated };
}

// Sheet files named sheetN.xml, ordered by N (sheet2 before sheet10).
export function fallbackSheetOrder(names) {
  const num = (n) => Number((/sheet(\d+)\.xml$/.exec(n) || [])[1] ?? Infinity);
  return names.filter((n) => /^xl\/worksheets\/[^/]+\.xml$/.test(n)).sort((a, b) => num(a) - num(b) || (a < b ? -1 : 1));
}

async function firstSheetPath(zip) {
  try {
    const wb = await readEntry(zip, 'xl/workbook.xml');
    const rels = await readEntry(zip, 'xl/_rels/workbook.xml.rels');
    const sheet = wb && /<sheet\b[^>]*>/.exec(wb);
    const rid = sheet && /\b(?:r:)?id="([^"]+)"/.exec(sheet[0]);
    if (rid && rels) {
      for (const rel of rels.matchAll(/<Relationship\b[^>]*>/g)) {
        if ((/\bId="([^"]+)"/.exec(rel[0]) || [])[1] !== rid[1]) continue;
        const target = (/\bTarget="([^"]+)"/.exec(rel[0]) || [])[1];
        if (!target) continue;
        const path = target.startsWith('/') ? target.slice(1) : 'xl/' + target.replace(/^\.\//, '');
        if (zip.entries.has(path)) return path;
      }
    }
  } catch { /* fall through to the numeric fallback */ }
  return fallbackSheetOrder([...zip.entries.keys()])[0];
}

export async function readXlsx(buf) {
  const zip = listZip(buf);
  const name = await firstSheetPath(zip);
  if (!name) throw new Error('No worksheet found in this file');
  const [sheetXml, ssXml] = await Promise.all([readEntry(zip, name), readEntry(zip, 'xl/sharedStrings.xml')]);
  return parseSheet(sheetXml, parseSharedStrings(ssXml));
}
