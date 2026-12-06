import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyOf, commitmentOf, encodePrivacyInvoke, encodeSettleSealedBatch, claimActions, OP } from '../sealed.js';

const E18 = 10n ** 18n;
const key = keyOf('0x5EC');
const intent = { pair: '0xabc', side: 0, maxSize: 5000n * E18, limitPxX128: 0x1999999999999999999999999999999an, expiry: 1765000000, key };

test('key and commitment match the Cairo fixture', () => {
  // contracts/tests/test_anonymizer.cairo::commitment_fixture_for_js_parity
  assert.equal(key, '0x4bd24d153e1b91d20939b871b0fbdbbfb66a4bc64cb44d4cc7ad5d21fb6023c');
  assert.equal(commitmentOf(intent), '0x51bb0082d4a4cbbb8a5a6ba67ed0678611c59be506f4e8f6c35958cedd277d8');
});

test('privacy_invoke calldata layout: 4 + 8 + 3 felts', () => {
  const cd = encodePrivacyInvoke({ op: OP.DEPOSIT, commitment: '0x1', token: '0x2', amount: 5n });
  assert.equal(cd.length, 15);
  assert.deepEqual(cd.slice(0, 4), ['0x0', '0x1', '0x2', '0x5']);
});

test('settle_batch sealed layout', () => {
  const fill = { buy: intent, sell: { ...intent, side: 1 }, size: E18, priceX128: intent.limitPxX128 };
  const cd = encodeSettleSealedBatch('0x9', [fill]);
  assert.equal(cd.length, 2 + 8 + 8 + 2 + 2);
});

test('claim actions reference the two open notes', () => {
  const a = claimActions({ helper: '0xh', base: '0xb', quote: '0xq', commitment: '0x1', secret: '0x5EC', recipient: '0xme' });
  assert.equal(a.length, 3);
  assert.equal(a[0].amount, 'OPEN');
  assert.ok(a[2].calldata.includes('${openNoteIds[0]}') && a[2].calldata.includes('${openNoteIds[1]}'));
});
