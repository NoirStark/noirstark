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
