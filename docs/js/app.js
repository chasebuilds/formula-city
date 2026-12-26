import { Graph } from './graph.js';
import { Renderer } from './render.js';
import { PRESETS } from './presets.js';
import { parseText, toText, MAX_CELLS, isApplyKey } from './text.js';
import { readXlsx } from './xlsx.js';
import { encodeState, decodeState, TooLargeError } from './share.js';
import { isErr } from './formula.js';
import { findProblemTarget, suggestFix } from './hints.js';

const $ = (id) => document.getElementById(id);
const canvas = $('city');
const renderer = new Renderer(canvas);
const state = { graph: null, preset: null, sel: null, tracking: false, celebrated: false, lastCount: 0 };
const coarse = window.matchMedia('(pointer: coarse)').matches;
renderer.touchLabels = coarse;
const isPhone = () => window.innerWidth <= 640;
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};

// ---- theme / motion ------------------------------------------------------
const mqDark = window.matchMedia('(prefers-color-scheme: dark)');
const mqMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let stored = store.get('formula-city-theme');
function applyTheme(name) {
  document.documentElement.dataset.theme = name;
  renderer.setTheme(name === 'dawn' ? 'dawn' : 'night');
  $('themeBtn').setAttribute('aria-pressed', String(name === 'dawn'));
}
applyTheme(stored || (mqDark.matches ? 'night' : 'dawn'));
mqDark.addEventListener?.('change', (e) => { if (!stored) applyTheme(e.matches ? 'night' : 'dawn'); });
$('themeBtn').addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dawn' ? 'night' : 'dawn';
  stored = next;
  store.set('formula-city-theme', next);
  applyTheme(next);
});
renderer.setMotion(!mqMotion.matches);
mqMotion.addEventListener?.('change', (e) => renderer.setMotion(!e.matches));

$('hint').textContent = coarse ? 'Tap a building. Pinch to zoom.' : 'Click a building to trace it. Drag to pan, scroll to zoom, double-click to reset.';

// ---- helpers -------------------------------------------------------------
const fmt = (v) => {
  if (isErr(v)) return v.code;
  if (typeof v === 'number') return Number.isInteger(v) ? v.toLocaleString('en-US') : String(Number(v.toFixed(4)));
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return String(v ?? '');
};
const live = (msg) => { $('live').textContent = ''; setTimeout(() => { $('live').textContent = msg; }, 30); };
let toastTimer = 0;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
}
const tip = $('tip');
let tipAddr = null;
function hideTip() { tip.hidden = true; tipAddr = null; renderer.setHover(null); }

// Keep the fit area between the top bar and the bottom hint (or the open bottom sheet on phones).
function updateInsets(instant) {
  const top = document.querySelector('.top').getBoundingClientRect().bottom + 6;
  const bottom = isPhone() ? ($('panel').hidden ? 46 : $('panel').offsetHeight + 20) : 48;
  renderer.setInsets({ t: top, b: bottom, l: 0, r: 0 }, instant);
}

// ---- state -> UI ---------------------------------------------------------
let hashTimer = 0;
async function currentHash() {
  const sel = state.sel ? `&t=${state.sel}` : '';
  return state.preset ? `#p=${state.preset}${sel}` : `#c=${await encodeState(toText(state.graph.raw))}${sel}`;
}
function syncHash() {
  clearTimeout(hashTimer);
  hashTimer = setTimeout(async () => { try { history.replaceState(null, '', await currentHash()); } catch {} }, 250);
}

function buildCellButtons() {
  const box = $('cells');
  const focused = document.activeElement?.dataset?.addr;
  box.textContent = '';
  const cells = [...state.graph.cells.values()].sort((a, b) => a.row - b.row || a.col - b.col).slice(0, 600);
  for (const c of cells) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.addr = c.addr;
    b.setAttribute('aria-label', `${c.addr}, ${fmt(c.value)}${c.kind === 'formula' ? ', formula ' + c.raw : ''}${c.error ? ', error' : ''}`);
    b.addEventListener('focus', () => renderer.setFocus(c.addr));
    b.addEventListener('blur', () => renderer.setFocus(null));
    b.addEventListener('click', () => selectCell(c.addr));
    box.appendChild(b);
  }
  if (focused) box.querySelector(`[data-addr="${focused}"]`)?.focus();
}

function updateProblems(initial) {
  const { count } = state.graph.problems();
  const chip = $('problems');
  if (initial) { state.tracking = count > 0; state.celebrated = false; state.lastCount = count; }
  else if (count > 0 && !state.tracking) { state.tracking = true; state.celebrated = false; }
  if (!state.tracking) { chip.hidden = true; return; }
  chip.hidden = false;
  if (count === 0) {
    chip.classList.add('ok');
    $('problemsText').textContent = 'All fixed. The city is lit.';
    if (state.lastCount > 0 && !state.celebrated) {
      state.celebrated = true;
      renderer.burst();
      live('All problems fixed. The city is restored.');
    }
  } else {
    chip.classList.remove('ok');
    $('problemsText').textContent = `${count} problem${count === 1 ? '' : 's'} left`;
  }
  state.lastCount = count;
}

function maybeCoach() {
  renderer.setCoach(null);
  const forced = /[&]coach\b/.test(location.hash);
  if (state.preset !== 'broken' || (store.get('formula-city-coach') && !forced)) return;
  const first = state.graph.problems().list[0];
  if (first) renderer.setCoach(first.addr, coarse ? 'Tap the glowing red building' : 'Click the glowing red building');
}

function loadMap(map, { preset = null, note = '' } = {}) {
  state.graph = new Graph(map);
  state.preset = preset;
  state.sel = null;
  hideTip();
  clearTrace(true);
  updateProblems(true);
  updateInsets(true);
  renderer.setGraph(state.graph, { fresh: true });
  buildCellButtons();
  for (const b of document.querySelectorAll('[data-preset]')) b.setAttribute('aria-pressed', String(b.dataset.preset === preset));
  live(`Loaded ${state.graph.cells.size} cells${note ? '. ' + note : ''}.`);
  maybeCoach();
  syncHash();
}

function loadPreset(key) { loadMap(parseText(PRESETS[key].text), { preset: key }); }

// ---- trace ---------------------------------------------------------------
function describe(addr) {
  const c = state.graph.get(addr);
  const up = state.graph.upstream(addr), down = state.graph.downstream(addr);
  return { c, up, down, msg: `${addr} depends on ${up.size} cell${up.size === 1 ? '' : 's'}, feeds ${down.size}` };
}

function selectCell(addr) {
  if (!state.graph.has(addr)) return;
  state.sel = addr;
  store.set('formula-city-coach', '1');
  renderer.setCoach(null);
  const { c, up, down, msg } = describe(addr);
  renderer.setTrace(addr, up, down);
  $('panel').hidden = false;
  $('pAddr').textContent = addr;
  $('pResult').textContent = fmt(c.value);
  $('pResult').classList.toggle('bad', c.error);
  $('formula').value = c.raw;
  $('pUp').textContent = up.size;
  $('pDown').textContent = down.size;
  $('pKind').textContent = c.error ? (c.origin ? 'Source of an error' : 'Inherits an error') : c.kind === 'formula' ? 'Formula' : c.kind === 'number' ? 'Number' : 'Text';
  $('pHelp').textContent = c.error && c.origin ? 'This building is cracked. Fix the formula and press Enter, or tap Hint.' : 'Edit and press Enter to rebuild the city.';
  $('hint').hidden = isPhone();
  live(msg);
  updateInsets();
  if (isPhone()) renderer.focusOn(addr, 1);
  syncHash();
}

function clearTrace(silent) {
  const wasOpen = !$('panel').hidden;
  state.sel = null;
  renderer.setTrace(null);
  $('panel').hidden = true;
  $('panel').style.transform = '';
  $('hint').hidden = false;
  if (silent) return;
  updateInsets();
  if (isPhone() && wasOpen) renderer.resetCamera();
  syncHash();
}

function applyEdit() {
  const addr = state.sel;
  if (!addr) return;
  state.graph.setCell(addr, $('formula').value);
  hideTip();
  renderer.setGraph(state.graph, { changed: addr });
  buildCellButtons();
  state.preset = state.preset && toText(state.graph.raw) === toText(parseText(PRESETS[state.preset].text)) ? state.preset : null;
  updateProblems(false);
  if (state.graph.has(addr)) {
    selectCell(addr);
    live(`Applied. ${addr} is now ${fmt(state.graph.get(addr).value)}. ${describe(addr).msg}`);
  } else { clearTrace(); live(`${addr} removed.`); }
  syncHash();
}

$('formula').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) e.preventDefault(); if (isApplyKey(e)) applyEdit(); });
$('applyBtn').addEventListener('click', applyEdit);
$('closePanel').addEventListener('click', () => clearTrace());
$('hintBtn').addEventListener('click', () => {
  const target = findProblemTarget(state.graph, state.sel);
  const fix = target && suggestFix(state.graph, target);
  if (!fix) { $('pHelp').textContent = 'No problems left. Edit any cell to explore.'; return; }
  if (target !== state.sel) selectCell(target);
  $('formula').value = fix.text;
  $('pHelp').textContent = `${fix.why} Press Apply to try it.`;
  if (!coarse) $('formula').focus();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if ($('loadDlg').open) return;
    clearTrace();
    renderer.setFocus(null);
  }
});

// swipe the bottom sheet down to dismiss it
{
  const panel = $('panel');
  let y0 = null, dy = 0;
  const grip = (e) => isPhone() && e.target.closest('.grab, .phead') && !e.target.closest('button');
  panel.addEventListener('pointerdown', (e) => { if (grip(e)) { y0 = e.clientY; dy = 0; panel.setPointerCapture(e.pointerId); } });
  panel.addEventListener('pointermove', (e) => {
    if (y0 === null) return;
    dy = Math.max(0, e.clientY - y0);
    panel.style.transform = `translateY(${dy}px)`;
  });
  const end = () => {
    if (y0 === null) return;
    y0 = null;
    if (dy > 60) clearTrace(); else panel.style.transform = '';
  };
  panel.addEventListener('pointerup', end);
  panel.addEventListener('pointercancel', end);
}

// ---- canvas controls & tooltip ------------------------------------------
renderer.controls({
  onHover(addr, x, y) {
    renderer.setHover(addr);
    canvas.style.cursor = addr ? 'pointer' : '';
    if (!addr) { tip.hidden = true; tipAddr = null; return; }
    if (addr !== tipAddr) {
      tipAddr = addr;
      const c = state.graph.get(addr);
      $('tipAddr').textContent = addr;
      $('tipFormula').textContent = c.kind === 'formula' ? c.raw : `value: ${c.raw}`;
      $('tipResult').textContent = c.kind === 'formula' ? `= ${fmt(c.value)}` : '';
      $('tipResult').classList.toggle('bad', c.error);
    }
    tip.hidden = false;
    const w = tip.offsetWidth;
    const px = Math.min(x + 16, window.innerWidth - w - 8);
    tip.style.transform = `translate(${Math.max(8, px)}px, ${Math.min(y + 18, window.innerHeight - 90)}px)`;
  },
  onClick(addr) { if (addr) selectCell(addr); else clearTrace(); },
});

// ---- presets, load, share -----------------------------------------------
for (const b of document.querySelectorAll('[data-preset]')) b.addEventListener('click', () => loadPreset(b.dataset.preset));

const dlg = $('loadDlg');
$('loadBtn').addEventListener('click', () => { dlg.showModal(); $('pasteBox').focus(); });
$('dlgCancel').addEventListener('click', () => dlg.close());
$('dlgLoad').addEventListener('click', () => {
  const map = parseText($('pasteBox').value);
  if (!map.size) { $('dlgMsg').textContent = 'No cells found. Use lines like  A1: =SUM(B1:B3)  or  B2: 42'; return; }
  dlg.close();
  loadMap(map, {});
  if (map.size >= MAX_CELLS) toast(`Loaded the first ${MAX_CELLS} cells`);
});
$('fileInput').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) { dlg.close(); loadFile(f); } e.target.value = ''; });

async function loadFile(file) {
  try {
    let map, note = '';
    if (/\.xlsx$/i.test(file.name)) {
      const r = await readXlsx(await file.arrayBuffer());
      map = r.cells;
      if (r.skipped) note = `${r.skipped} shared or array formulas were loaded as their cached values`;
      if (r.truncated) note = `Loaded the first ${MAX_CELLS} cells`;
    } else {
      map = parseText(await file.text());
      if (map.size >= MAX_CELLS) note = `Loaded the first ${MAX_CELLS} cells`;
    }
    if (!map.size) throw new Error('No cells found in that file');
    loadMap(map, { note });
    if (note) toast(note);
  } catch (err) {
    toast(err instanceof TooLargeError ? 'That file is too large to open safely.' : `Could not read that file: ${err.message}`);
  }
}

let dragDepth = 0;
window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; $('drop').hidden = false; });
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('drop').hidden = true; } });
window.addEventListener('drop', (e) => {
  e.preventDefault(); dragDepth = 0; $('drop').hidden = true;
  const f = e.dataTransfer?.files?.[0];
  if (f) loadFile(f);
});

$('shareBtn').addEventListener('click', async () => {
  clearTimeout(hashTimer);
  history.replaceState(null, '', await currentHash());
  try { await navigator.clipboard.writeText(location.href); toast('Link copied. Anyone with it sees your city.'); }
  catch { toast('Copy the address bar to share this city.'); }
});

// ---- boot ---------------------------------------------------------------
async function loadFromHash() {
  const m = /^#(?:p=([a-z]+)|c=([A-Za-z0-9_-]+))(?:&t=([A-Z]+\d+))?/.exec(location.hash);
  try {
    if (m && m[2]) loadMap(parseText(await decodeState(m[2])), {});
    else if (m && PRESETS[m[1]]) loadPreset(m[1]);
    else loadPreset('coffee');
  } catch (err) {
    toast(err instanceof TooLargeError ? 'That link is too big to open (over 1 MB of text).' : 'That link could not be read. Showing the demo city.');
    loadPreset('coffee');
  }
  if (m && m[3]) setTimeout(() => selectCell(m[3]), 50);
  const th = /[&]theme=(night|dawn)/.exec(location.hash);
  if (th) applyTheme(th[1]);
  // screenshot helper: #p=coffee&theme=night&settle=4 fast-forwards the animation
  const st = /[&]settle=(\d+)/.exec(location.hash);
  if (st) setTimeout(() => renderer.settle(Number(st[1])), 120);
}

window.addEventListener('resize', () => { updateInsets(true); renderer.resize(); });
// a pasted or edited link in this tab loads that city; our own replaceState calls do not fire this
window.addEventListener('hashchange', () => { if (state.graph) loadFromHash(); });
updateInsets(true);
renderer.start();
loadFromHash();
