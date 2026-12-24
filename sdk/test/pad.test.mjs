import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seal, open, pad, BUCKET, generateSealKeypair, randomFelt, b64 } from '../seal.js';

const intent = (maxSize) => ({ trader: '0x' + '1'.repeat(63), pair: '0x' + '2'.repeat(63), side: 0, maxSize, limitPxX128: '0x1999999999999999999999999999999a', expiry: 1766600000, nonce: randomFelt() });

test('pad fills to the bucket and stays valid JSON', () => {
  const j = JSON.stringify({ a: 1 });
  const p = pad(j);
  assert.equal(new TextEncoder().encode(p).length, BUCKET);
  assert.deepEqual(JSON.parse(p), { a: 1 });
  assert.equal(new TextEncoder().encode(pad(' '.repeat(BUCKET))).length, BUCKET);
  assert.equal(new TextEncoder().encode(pad(' '.repeat(BUCKET + 1))).length, 2 * BUCKET);
});

test('ciphertext length does not depend on the order', async () => {
  const kp = await generateSealKeypair();
  const small = await seal({ intent: intent('1'), signature: ['0x1', '0x2'], viewKey: '0x1' }, kp.publicKey);
  const big = await seal({ intent: intent('123456789012345678901234567890'), signature: ['0x' + 'a'.repeat(63), '0x' + 'b'.repeat(63)], viewKey: randomFelt() }, kp.publicKey);
  assert.equal(b64.dec(small.ct).length, BUCKET + 16);
  assert.equal(b64.dec(big.ct).length, BUCKET + 16);
  const back = await open(big, kp.privateJwk);
  assert.equal(back.intent.maxSize, '123456789012345678901234567890');
});
