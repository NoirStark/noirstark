import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPairs, pairId } from '../lib/pairs.js';
test('pairs load with ids', () => {
  const ps = loadPairs();
  assert.ok(ps.length >= 3);
  for (const p of ps) { assert.match(p.id, /^0x[0-9a-f]+$/); assert.ok(p.base.address && p.quote.address); }
  assert.notEqual(pairId('0x1', '0x2'), pairId('0x2', '0x1'));
});
