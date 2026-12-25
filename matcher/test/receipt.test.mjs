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

import { signCancel, verifyCancel, verifyReceipt as vr, signReceipt as sr } from '../lib/receipt.js';
test('cancel receipts verify under their own domain and never as window receipts', async () => {
  const k = receiptKeyFrom((await generateSealKeypair()).privateJwk);
  const c = signCancel(k, { hash: '0xabc', cancelledAt: 1700000000000, window: '0x' + '11'.repeat(32) });
  assert.ok(verifyCancel(receiptPublicHex(k), c));
  assert.ok(!verifyCancel(receiptPublicHex(k), { ...c, cancelledAt: c.cancelledAt + 1 }));
  // same fields signed as a window receipt do not pass as a cancel, and vice versa
  const w = sr(k, { hash: '0xabc', receivedAt: 1700000000000, window: c.window });
  assert.ok(!verifyCancel(receiptPublicHex(k), { hash: w.hash, cancelledAt: w.receivedAt, window: w.window, sig: w.sig }));
  assert.ok(!vr(receiptPublicHex(k), { hash: c.hash, receivedAt: c.cancelledAt, window: c.window, sig: c.sig }));
});

import { signClose, verifyClose } from '../lib/receipt.js';
test('close receipts sign the whole window and never pass under another domain', async () => {
  const k = receiptKeyFrom((await generateSealKeypair()).privateJwk);
  const d = signClose(k, { commit: '0x' + '11'.repeat(32), seed: '0x' + '22'.repeat(32), waitMs: 61000, openedAt: 1700000000000, closedAt: 1700000061000, txs: '' });
  assert.equal(d.txs, '-');
  assert.ok(verifyClose(receiptPublicHex(k), d));
  assert.ok(!verifyClose(receiptPublicHex(k), { ...d, closedAt: d.closedAt + 1 }));
  assert.ok(!verifyClose(receiptPublicHex(k), { ...d, txs: '0xabc' }));
  const other = receiptKeyFrom((await generateSealKeypair()).privateJwk);
  assert.ok(!verifyClose(receiptPublicHex(other), d));
});
