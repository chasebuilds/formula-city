import test from 'node:test';
import assert from 'node:assert/strict';
import { rectsOverlap, cullLabels, pickLabels, fitCamera } from '../docs/js/layout.js';

const cell = (addr, col, row, kind = 'number', height = 20) => ({ addr, col, row, kind, height, depth: col + row });

test('rectsOverlap detects overlap and separation', () => {
  assert.equal(rectsOverlap({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 5, w: 10, h: 10 }), true);
  assert.equal(rectsOverlap({ x: 0, y: 0, w: 10, h: 10 }, { x: 30, y: 0, w: 10, h: 10 }), false);
});

test('cullLabels keeps the first of overlapping labels', () => {
  const items = [{ id: 1, x: 0, y: 0, w: 40, h: 14 }, { id: 2, x: 10, y: 4, w: 40, h: 14 }, { id: 3, x: 100, y: 0, w: 40, h: 14 }];
  assert.deepEqual(cullLabels(items).map((i) => i.id), [1, 3]);
});

test('cullLabels keeps everything when nothing overlaps', () => {
  const items = Array.from({ length: 5 }, (_, i) => ({ x: i * 100, y: 0, w: 50, h: 14 }));
  assert.equal(cullLabels(items).length, 5);
});

test('pickLabels default: headers plus at most topN tallest buildings', () => {
  const cells = [cell('A1', 1, 1, 'text'), cell('B1', 2, 1, 'text'), cell('A2', 1, 2, 'text'), cell('C3', 3, 3, 'text')];
  for (let i = 0; i < 20; i++) cells.push(cell(`X${i}`, 2 + (i % 5), 2 + Math.floor(i / 5), 'number', i));
  const picked = pickLabels({ cells });
  const ids = picked.map((p) => p.addr);
  assert.ok(ids.includes('A1') && ids.includes('B1') && ids.includes('A2'));
  assert.ok(!ids.includes('C3'), 'interior text is not a header');
  assert.equal(picked.filter((p) => p.priority === 2).length, 8);
  assert.ok(ids.includes('X19') && !ids.includes('X0'));
});

test('pickLabels in trace mode: selection and direct neighbours only', () => {
  const cells = [cell('A1', 1, 1, 'text'), cell('B2', 2, 2), cell('C2', 3, 2), cell('D2', 4, 2), cell('Z9', 9, 9, 'number', 99)];
  const picked = pickLabels({ cells, sel: 'C2', neighbours: () => ['B2', 'D2'] });
  assert.deepEqual(picked.map((p) => p.addr).sort(), ['B2', 'C2', 'D2']);
  assert.equal(picked[0].addr, 'C2');
});

test('pickLabels hover adds the hovered cell with top priority', () => {
  const cells = [cell('A1', 1, 1, 'text'), cell('B2', 2, 2, 'number', 5)];
  const picked = pickLabels({ cells, hover: 'B2' });
  assert.equal(picked[0].addr, 'B2');
  assert.equal(picked[0].priority, 0);
});

test('pickLabels orders front to back within a priority', () => {
  const cells = [cell('A1', 1, 1, 'text'), cell('B1', 5, 1, 'text'), cell('A5', 1, 5, 'text')];
  const picked = pickLabels({ cells });
  assert.equal(picked[0].depth >= picked[1].depth, true);
});

test('fitCamera fills the requested share of the width on a phone', () => {
  const bounds = { minX: -300, maxX: 300, minY: -100, maxY: 150 };
  const cam = fitCamera({ bounds, W: 375, H: 812, insets: { t: 110, r: 0, b: 20, l: 0 } });
  assert.ok(Math.abs(cam.z * 600 - 375 * 0.92) < 1e-6);
});

test('fitCamera is height limited when the city is tall', () => {
  const bounds = { minX: -100, maxX: 100, minY: -600, maxY: 600 };
  const cam = fitCamera({ bounds, W: 1280, H: 800, insets: { t: 90, r: 0, b: 50, l: 0 } });
  assert.ok(Math.abs(cam.z * 1200 - 660) < 1e-6);
});

test('fitCamera centres the bounds inside the inset area', () => {
  const bounds = { minX: -200, maxX: 200, minY: -100, maxY: 100 };
  const W = 800, H = 600, insets = { t: 100, r: 0, b: 0, l: 0 };
  const cam = fitCamera({ bounds, W, H, insets });
  const sy = (0 - cam.y) * cam.z + H / 2; // screen y of the bounds' centre (world y = 0)
  assert.ok(Math.abs(sy - (insets.t + (H - insets.t) / 2)) < 1e-6);
  const sx = (0 - cam.x) * cam.z + W / 2;
  assert.ok(Math.abs(sx - W / 2) < 1e-6);
});

test('fitCamera respects zoom limits', () => {
  const tiny = fitCamera({ bounds: { minX: 0, maxX: 1, minY: 0, maxY: 1 }, W: 800, H: 600, insets: { t: 0, r: 0, b: 0, l: 0 } });
  assert.equal(tiny.z, 2.2);
});

import { project, pickTilt, heightScale, cityBounds } from '../docs/js/layout.js';

test('project: classic isometric mapping', () => {
  assert.deepEqual(project(0, 0), { x: 0, y: 0 });
  assert.deepEqual(project(2, 0), { x: 64, y: 32 });
  assert.deepEqual(project(0, 2), { x: -64, y: 32 });
  assert.deepEqual(project(1, 1), { x: 0, y: 32 });
});

test('project: a steeper tilt stretches y only', () => {
  const a = project(3, 1, 0.5), b = project(3, 1, 1);
  assert.equal(a.x, b.x);
  assert.equal(b.y, a.y * 2);
});

test('pickTilt: landscape stays classic, portrait gets steeper and is capped', () => {
  const insets = { t: 110, r: 0, b: 40, l: 0 };
  assert.equal(pickTilt({ W: 1280, H: 800, insets }), 0.5);
  const phone = pickTilt({ W: 375, H: 812, insets });
  assert.ok(phone > 0.9 && phone <= 1.2);
  assert.equal(pickTilt({ W: 100, H: 2000, insets }), 1.2);
});

test('heightScale shortens towers as the camera steepens', () => {
  assert.equal(heightScale(0.5), 1);
  assert.ok(heightScale(1.2) < 0.9 && heightScale(1.2) > 0.8);
});

test('cityBounds: portrait tilt makes the buildings box taller relative to its width', () => {
  const cells = [];
  for (let c = 1; c <= 6; c++) for (let r = 1; r <= 4; r++) cells.push({ col: c, row: r, h: 30 });
  const asp = (t) => { const b = cityBounds(cells, { tilt: t, vs: heightScale(t) }); return (b.maxY - b.minY) / (b.maxX - b.minX); };
  assert.ok(asp(1.1) > asp(0.5) * 1.5);
});

test('cityBounds covers every building and ignores empty platform', () => {
  const b = cityBounds([{ col: 1, row: 1, h: 0 }], { tilt: 0.5, hs: 0.5, pad: 0 });
  assert.equal(b.minX, -32); assert.equal(b.maxX, 32);
  assert.deepEqual(cityBounds([]), { minX: -100, maxX: 100, minY: -60, maxY: 60 });
});
