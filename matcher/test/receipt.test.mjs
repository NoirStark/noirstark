import { test } from 'node:test';
import assert from 'node:assert/strict';
import { receiptKeyFrom, receiptPublicHex, signReceipt, verifyReceipt } from '../lib/receipt.js';
import { generateSealKeypair } from '../../sdk/seal.js';

test('receipt key is derived from the seal key and signs verifiable receipts', async () => {
  const seal = await generateSealKeypair();
  const k1 = receiptKeyFrom(seal.privateJwk), k2 = receiptKeyFrom(seal.privateJwk);
  assert.equal(receiptPublicHex(k1), receiptPublicHex(k2));
  assert.match(receiptPublicHex(k1), /^0x[0-9a-f]{64}$/);
  const r = signReceipt(k1, { hash: '0xabc', receivedAt: 1700000000000, window: '0x' + '11'.repeat(32) });
  assert.ok(verifyReceipt(receiptPublicHex(k1), r));
  assert.ok(!verifyReceipt(receiptPublicHex(k1), { ...r, receivedAt: r.receivedAt + 1 }));
  assert.ok(!verifyReceipt(receiptPublicHex(k1), { ...r, window: '0x' + '22'.repeat(32) }));
  const other = receiptKeyFrom((await generateSealKeypair()).privateJwk);
  assert.ok(!verifyReceipt(receiptPublicHex(other), r));
});
