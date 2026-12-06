import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cross, allocate } from '../lib/auction.js';

const X = 1n << 128n;
const mid = X / 10n; // 0.1
let t = 0;
const o = (id, trader, side, size, limit, extra = {}) => ({
  id, receivedAt: ++t, signature: ['0x1'], remaining: size,
  intent: { trader, pair: '0xabc', side, maxSize: size, limitPxX128: limit, expiry: 2_000_000_000, nonce: '0x' + id },
  ...extra,
});

test('allocate is exact and pro-rata', () => {
  const orders = [{ remaining: 100n }, { remaining: 300n }, { remaining: 600n }];
  const a = allocate(orders, 500n);
  assert.equal(a.reduce((s, x) => s + x, 0n), 500n);
  assert.deepEqual(a, [50n, 150n, 300n]);
  assert.deepEqual(allocate(orders, 5000n), [100n, 300n, 600n]);
  const b = allocate([{ remaining: 1n }, { remaining: 1n }, { remaining: 1n }], 2n);
  assert.deepEqual(b, [1n, 1n, 0n]); // remainder to earliest
});

test('midpoint cross fills the light side fully and the heavy side pro-rata', () => {
  const book = [
    o('b1', '0xA', 0, 1000n, mid),          // buy at mid exactly
    o('b2', '0xB', 0, 3000n, mid * 2n),     // buy, generous limit
    o('s1', '0xC', 1, 2000n, mid / 2n),     // sell, generous limit
    o('x1', '0xD', 0, 999n, mid - 1n),      // buy below mid → not eligible
    o('x2', '0xE', 1, 999n, mid + 1n),      // sell above mid → not eligible
  ];
  const r = cross(book, mid, 1_000_000);
  assert.equal(r.priceX128, mid);
  assert.equal(r.buyDemand, 4000n);
  assert.equal(r.sellSupply, 2000n);
  assert.equal(r.matchedBase, 2000n);
  const byBuyer = {};
  for (const f of r.fills) byBuyer[f.buy.trader] = (byBuyer[f.buy.trader] ?? 0n) + f.size;
  assert.deepEqual(byBuyer, { '0xA': 500n, '0xB': 1500n });
  for (const f of r.fills) { assert.equal(f.sell.trader, '0xC'); assert.equal(f.priceX128, mid); }
});

test('expired and self-crossing orders are skipped', () => {
  const book = [
    o('b1', '0xA', 0, 1000n, mid, { intent: { trader: '0xA', pair: '0xabc', side: 0, maxSize: 1000n, limitPxX128: mid, expiry: 1, nonce: '0x1' } }),
    o('b2', '0xA', 0, 1000n, mid),
    o('s1', '0xA', 1, 1000n, mid),
  ];
  const r = cross(book, mid, 1_000_000);
  assert.equal(r.fills.length, 0);
});

test('empty side → no fills', () => {
  const r = cross([o('b1', '0xA', 0, 10n, mid)], mid, 1_000_000);
  assert.equal(r.matchedBase, 0n);
  assert.equal(r.fills.length, 0);
});
