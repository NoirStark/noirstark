import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeIntent, encodeFill, encodeSettleBatch } from '../calldata.js';
import { seal, open, generateSealKeypair, randomFelt } from '../seal.js';
import { priceToX128, x128ToPrice, quoteAmount, u256Parts, X128 } from '../typedData.js';

const intent = { trader: '0x1234', pair: '0xabc', side: 0, maxSize: 5000n * 10n ** 18n, limitPxX128: X128 / 10n, expiry: 1765000000, nonce: '0x42' };

test('intent encodes to 9 felts', () => {
  const c = encodeIntent(intent);
  assert.equal(c.length, 9);
  assert.equal(c[0], '0x1234');
  assert.equal(c[2], '0x0');
});

test('fill and batch layout', () => {
  const fill = { buy: intent, buySig: ['0x1', '0x2'], sell: { ...intent, side: 1, trader: '0x999' }, sellSig: ['0x3', '0x4'], size: 10n ** 18n, priceX128: X128 / 10n };
  const f = encodeFill(fill);
  assert.equal(f.length, 9 + 3 + 9 + 3 + 2 + 2);
  const b = encodeSettleBatch('0x7', [fill, fill]);
  assert.equal(b[0], '0x7');
  assert.equal(b[1], '0x2');
  assert.equal(b.length, 2 + 2 * f.length);
});

test('price conversions round-trip', () => {
  const px = priceToX128('0.0642', 18, 6); // STRK/USDC
  assert.equal(x128ToPrice(px, 18, 6, 4), '0.0642');
  const q = quoteAmount(1000n * 10n ** 18n, px); // 1000 STRK → 64.2 USDC (6 dec)
  assert.ok(q >= 64_199_999n && q <= 64_200_000n, String(q));
  const parts = u256Parts((1n << 130n) + 5n);
  assert.equal(parts.low, '5');
  assert.equal(parts.high, '4');
});

test('seal / open round-trip and tamper detection', async () => {
  const kp = await generateSealKeypair();
  const env = await seal({ hello: 'noir', n: randomFelt() }, kp.publicKey);
  const out = await open(env, kp.privateJwk);
  assert.equal(out.hello, 'noir');
  const bad = { ...env, ct: env.ct.slice(0, -4) + 'AAAA' };
  await assert.rejects(open(bad, kp.privateJwk));
});
