import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSettleCall } from '../lib/settle.js';
import { keyOf } from '../../sdk/sealed.js';
const E18 = 10n ** 18n;
const i = { pair: '0xabc', side: 0, maxSize: 10n * E18, limitPxX128: 1n << 124n, expiry: 2_000_000_000, key: keyOf('0x1') };
test('strk20 mode encodes SealedFill without signatures', () => {
  const c = buildSettleCall('0xdead', '0x1', [{ buy: i, sell: { ...i, side: 1, key: keyOf('0x2') }, size: E18, priceX128: 1n << 124n }], 'strk20');
  assert.equal(c.entrypoint, 'settle_batch');
  assert.equal(c.calldata.length, 2 + 8 + 8 + 4);
});
test('account mode still encodes signed fills', () => {
  const a = { ...i, trader: '0x1', nonce: '0x7' };
  const c = buildSettleCall('0xdead', '0x1', [{ buy: a, buySig: ['0x1', '0x2'], sell: { ...a, side: 1, trader: '0x2' }, sellSig: ['0x3', '0x4'], size: E18, priceX128: 1n << 124n }], 'account');
  assert.equal(c.calldata.length, 2 + 9 + 3 + 9 + 3 + 4);
});
