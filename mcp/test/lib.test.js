import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toUnits, fromUnits, limitFromMid, quoteFor, checkCap, parseCaps, SIDES } from '../lib.js';
import { priceToX128 } from '../../sdk/typedData.js';

const STRK_USDC = { base: { symbol: 'STRK', decimals: 18 }, quote: { symbol: 'USDC', decimals: 6 } };

test('units round trip', () => {
  assert.equal(toUnits('12.5', 18), 12500000000000000000n);
  assert.equal(fromUnits(12500000000000000000n, 18), '12.5');
  assert.equal(fromUnits(1n, 6), '0.000001');
  assert.equal(fromUnits(0n, 6), '0');
  assert.throws(() => toUnits('-1', 18));
  assert.throws(() => toUnits('1e3', 18));
  assert.throws(() => toUnits('0.1234567', 6));
});

test('limit from mid, 50 bps each side', () => {
  const mid = priceToX128('0.1', 18, 6);
  const buy = limitFromMid(mid, SIDES.buy, 50), sell = limitFromMid(mid, SIDES.sell, 50);
  assert.ok(buy > mid && sell < mid);
  assert.equal(buy - mid, (mid * 50n) / 10000n);
  assert.throws(() => limitFromMid(mid, 0, 20000));
});

test('quote needed for a buy', () => {
  const px = priceToX128('0.1', 18, 6); // 0.1 USDC per STRK
  const q = quoteFor(toUnits("20", 18), px); // 2 USDC, Q128 floors by at most one unit
  assert.ok(q === 2_000_000n || q === 1_999_999n, String(q));
});

test('caps', () => {
  const caps = parseCaps('{"STRK":"100"}', { STRK: '1', ETH: '0.05' });
  assert.equal(caps.STRK, '100'); assert.equal(caps.ETH, '0.05');
  checkCap(toUnits('100', 18), STRK_USDC, caps);
  assert.throws(() => checkCap(toUnits('100.000000000000000001', 18), STRK_USDC, caps), /per-order cap/);
  assert.throws(() => parseCaps('nope', {}));
});
