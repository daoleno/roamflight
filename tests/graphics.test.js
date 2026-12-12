import { test } from 'node:test';
import assert from 'node:assert/strict';
import { graphicsProfile, pixelLimit, adaptRatio } from '../src/graphics.js';
test('touch and constrained devices use a smaller buffer and shadow atlas', () => {
  const high = graphicsProfile({ cores: 12, memory: 8, textureSize: 16384 });
  assert.equal(high.tier, 'high');
  for (const hardware of [{ touch: true }, { cores: 4 }, { memory: 2 }, { textureSize: 4096 }]) {
    const light = graphicsProfile(hardware);
    assert.equal(light.tier, 'light');
    assert.ok(light.shadowSize < high.shadowSize);
    assert.ok(pixelLimit(light, 390, 844, 3) < pixelLimit(high, 390, 844, 3));
    assert.ok(pixelLimit(light, 3840, 2160, 2) ** 2 * 3840 * 2160 <= light.maxPixels + 1);
  }
});
test('frame budget has a dead band and respects resolution limits', () => {
  const light = graphicsProfile({ touch: true }),
    high = graphicsProfile({ cores: 12 });
  assert.equal(adaptRatio(light, 32, 1, 1.35), 1);
  assert.equal(adaptRatio(high, 32, 1, 1.35), 0.875);
  assert.equal(adaptRatio(high, 16, 1.3, 1.35), 1.35);
  assert.equal(adaptRatio(light, 42, 0.76, 1), 0.75);
  assert.equal(adaptRatio(high, 50, 0.6, 0.6), 0.6);
});
