import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { tour, guide } from '../src/street-guide.js';
const root = new URL('../public/assets/streets-v1/', import.meta.url);
const file = (name) => readFileSync(new URL(name, root));
const index = JSON.parse(file('index.json'));
function records(x, z) {
  const i = Math.floor(x / index.size),
    j = Math.floor(z / index.size),
    [offset, length] = index.tiles[[i, j]];
  return JSON.parse(
    gunzipSync(
      file(Math.floor(i / 8) + '_' + Math.floor(j / 8) + '.pack').subarray(offset, offset + length),
    ),
  );
}
test('the distributed street packs contain mapped stops and sourced heights at their projected positions', () => {
  const museum = guide.find((p) => p[0] === '成都博物馆'),
    rows = records(museum[2], museum[3]);
  assert.ok(
    rows.some(
      ([k, , attr, rings]) =>
        k === 'b' &&
        attr[0] === 47 &&
        attr[1] === 1 &&
        Math.min(...rings[0].filter((_, i) => i % 2 === 0)) <= museum[2] % 1200,
    ),
  );
  for (const [name, , x, z] of tour) {
    const features = records(x, z);
    assert.ok(
      features.some(([k, n]) => k === 'p' && n === name),
      name,
    );
  }
  const bridge = tour.at(-1);
  assert.ok(records(bridge[2], bridge[3]).some(([k, n]) => k === 'deck' && n === bridge[0]));
});
test('twenty districts have measured street inventory and the searchable records retain local provenance', () => {
  const coverage = JSON.parse(file('coverage.json')),
    places = JSON.parse(gunzipSync(file('places.gzdata')));
  assert.equal(index.districts.length, 20);
  assert.equal(places.length, coverage.search);
  for (const district of index.districts) {
    const d = coverage.districts[district];
    assert.ok(d.places > 0 && d.street > 0);
    assert.equal(
      d.buildings,
      (d.height_source || 0) + (d.height_floors || 0) + (d.height_remote || 0) + d.height_default,
    );
  }
  const target = places.find((p) => p[0] === '简阳市人民政府');
  assert.equal(index.districts[target[4]], '简阳市');
  assert.ok(
    records(target[2], target[3]).some(
      ([k, n, meta]) =>
        k === 'p' && n === target[0] && meta[1] === target[4] && meta[2] === target[5],
    ),
  );
});

test('the historical pavilion lies in Jinjiang and the covered bridge connects both district banks', async () => {
  const { contains, geographic } = await import('../src/chengdu-geo.js');
  const districts = JSON.parse(file('districts.json'));
  const at = (x, z) => districts.find((a) => contains(a, geographic(x / 1000, z / 1000)))?.zh;
  const [, , x, z] = guide.find((p) => p[0] === '合江亭');
  assert.equal(at(x, z), '锦江区');
  assert.equal(at(7981, 6167), '锦江区');
  assert.equal(at(7957, 6243), '武侯区');
  const candidates = JSON.parse(gunzipSync(file('places.gzdata'))).filter((p) => p[0] === '合江亭');
  assert.deepEqual(
    candidates.map((p) => [p[1], index.districts[p[4]]]).sort(),
    [
      ['公交站', '锦江区'],
      ['历史建筑', '锦江区'],
    ].sort(),
  );
});

test('regional skyline triangles keep the local metre outline and height of the museum', () => {
  const [, , x, z] = guide.find((p) => p[0] === '成都博物馆');
  const [kind, , [height], [ring]] = records(x, z).find(
    ([kind, , attr, rings]) =>
      kind === 'b' &&
      attr[0] === 47 &&
      Math.min(...rings[0].filter((_, i) => i % 2 === 0)) <= x % 1200 &&
      Math.max(...rings[0].filter((_, i) => i % 2 === 0)) >= x % 1200 &&
      Math.min(...rings[0].filter((_, i) => i % 2 === 1)) <= z % 1200 &&
      Math.max(...rings[0].filter((_, i) => i % 2 === 1)) >= z % 1200,
  );
  assert.equal(kind, 'b');
  const bytes = gunzipSync(file('skyline.gzdata'));
  const roof = new Set();
  for (let offset = 0; offset < bytes.length;) {
    const i = bytes.readInt32LE(offset),
      j = bytes.readInt32LE(offset + 4),
      length = bytes.readInt32LE(offset + 8);
    offset += 12;
    assert.ok(length > 0 && length % 9 === 0 && offset + length * 2 <= bytes.length);
    if (i === Math.floor(x / 1200) && j === Math.floor(z / 1200))
      for (let k = offset; k < offset + length * 2; k += 6)
        if (bytes.readInt16LE(k + 2) === height)
          roof.add([bytes.readInt16LE(k), bytes.readInt16LE(k + 4)].join(','));
    offset += length * 2;
  }
  for (let i = 0; i < ring.length; i += 2) assert.ok(roof.has([ring[i], ring[i + 1]].join(',')));
});

test('street backdrop patches preserve each DEM cell and enclose the rendered terrain', async () => {
  const { Vector3 } = await import('three');
  const { streetBackdrop } = await import('../src/street-backdrop.js');
  // Include partial patches at the south and east edges and a peak inside a patch.
  const cols = 36,
    rows = 21;
  const heights = new Int16Array(cols * rows);
  heights[8 * cols + 8] = 2980;
  const group = streetBackdrop(
    { grid: [cols, rows] },
    { left: -4, right: 13, top: -5, bottom: 8 },
    heights,
    null,
  );
  const cells = new Set(),
    point = new Vector3();
  for (const mesh of group.children) {
    const { index, attributes, boundingSphere } = mesh.geometry;
    for (let i = 0; i < index.count; i += 6) {
      const origin = index.getX(i);
      assert.deepEqual(
        [...index.array.subarray(i, i + 6)],
        [origin, origin + cols, origin + 1, origin + cols, origin + cols + 1, origin + 1],
      );
      assert.ok(!cells.has(origin));
      cells.add(origin);
    }
    for (const vertex of index.array) {
      point.fromBufferAttribute(attributes.position, vertex);
      assert.equal(point.y, heights[vertex] - 2);
      assert.ok(point.distanceTo(boundingSphere.center) <= boundingSphere.radius + 1e-6);
    }
  }
  assert.equal(cells.size, (cols - 1) * (rows - 1));
});

test('building uses stay aligned with each central pack and only fill missing heights', async () => {
  const { facadePlan } = await import('../src/street-facade.js');
  const uses = JSON.parse(gunzipSync(file('building-use.gzdata')));
  let mapped = 0,
    corrected = 0;
  for (const [key, [types, heights]] of Object.entries(uses)) {
    const [i, j] = key.split(',').map(Number);
    const buildings = records(i * index.size, j * index.size).filter((row) => row[0] === 'b');
    assert.equal(types.length, buildings.length, key);
    mapped += types.replaceAll('-', '').length;
    for (const [ordinal, h] of Object.entries(heights)) {
      assert.deepEqual(buildings[ordinal][2], [8, 0]);
      assert.equal(h, 60);
      corrected++;
    }
  }
  assert.equal(mapped, 26041);
  assert.equal(corrected, 1);
  assert.equal(facadePlan('r', 2800, 93, 2, 4).floors, 29);
  assert.equal(facadePlan('r', 2800, 93, 2, 4).style, 2);
  assert.equal(facadePlan('m', 800, 15, 1, 4).style, 5);
  assert.equal(facadePlan('-', 600, 8, 0, 1).style, 1);
});

test('junctions use incident road segments and ignore grade-separated crossings', async () => {
  const { roadSegments } = await import('../src/street-detail.js');
  const segments = roadSegments([
    ['motor', '', 13, [[0, 0, 10, 0, 20, 0]]],
    ['main', '', 10, [[10, 0, 10, 50]]],
    ['bridge', '', 12, [[5, -5, 5, 5]]],
  ]);
  assert.equal(segments[0].b.count, 3);
  assert.equal(segments[3].a.count, 1);
  assert.equal(segments[3].b.count, 1);
});

test('the two views share the covered bridge axis and its clearance envelope', async () => {
  const { coveredBridge, bridgeCentre } = await import('../src/chengdu-bridge.js');
  const deck = records(...bridgeCentre).find((r) => r[0] === 'deck' && r[1] === '安顺廊桥')[3][0];
  for (let axis = 0; axis < 2; axis++) {
    const points = deck.filter((_, i) => i % 2 === axis);
    assert.equal(points.reduce((a, b) => a + b) / points.length, bridgeCentre[axis] % index.size);
  }
  const bridge = coveredBridge({ value: 0 });
  bridge.geometry.computeBoundingBox();
  assert.ok(bridge.geometry.boundingBox.max.y <= 12);
  assert.ok(bridge.geometry.boundingBox.max.y > 11);
});
