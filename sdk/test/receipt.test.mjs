import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verifyReceipt } from '../receipt.js';
import { receiptKeyFrom, receiptPublicHex, signReceipt } from '../../matcher/lib/receipt.js';
import { generateSealKeypair } from '../seal.js';
test('browser-side verify agrees with the matcher signature', async () => {
  const k = receiptKeyFrom((await generateSealKeypair()).privateJwk);
  const r = signReceipt(k, { hash: '0x1', receivedAt: 1, window: '0x' + 'ab'.repeat(32) });
  assert.equal(await verifyReceipt(receiptPublicHex(k), r), true);
  assert.equal(await verifyReceipt(receiptPublicHex(k), { ...r, hash: '0x2' }), false);
});
import { verifyCancelReceipt } from '../receipt.js';
import { signCancel } from '../../matcher/lib/receipt.js';
test('browser-side cancel verify agrees with the matcher signature and rejects a window receipt', async () => {
  const k = receiptKeyFrom((await generateSealKeypair()).privateJwk);
  const c = signCancel(k, { hash: '0x1', cancelledAt: 2, window: '0x' + 'ab'.repeat(32) });
  assert.equal(await verifyCancelReceipt(receiptPublicHex(k), c), true);
  assert.equal(await verifyCancelReceipt(receiptPublicHex(k), { ...c, hash: '0x2' }), false);
  const w = signReceipt(k, { hash: '0x1', receivedAt: 2, window: c.window });
  assert.equal(await verifyCancelReceipt(receiptPublicHex(k), { hash: w.hash, cancelledAt: w.receivedAt, window: w.window, sig: w.sig }), false);
  assert.equal(await verifyReceipt(receiptPublicHex(k), null), false);
});
