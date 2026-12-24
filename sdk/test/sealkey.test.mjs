import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createPrivateKey, sign } from 'node:crypto';
import { seal, open, generateSealKeypair } from '../seal.js';
import { verifySealKey, kidOf, sealKeyMessage } from '../sealkey.js';

// a matcher-side identity key, as lib/receipt.js derives it (Ed25519 from a 32-byte seed)
const seed = createHash('sha256').update('test').digest();
const identity = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' });
const identityHex = '0x' + Buffer.from(identity.export({ format: 'jwk' }).x, 'base64url').toString('hex');

async function advertised() {
  const kp = await generateSealKeypair();
  const k = { publicKey: kp.publicKey, kid: await kidOf(kp.publicKey), notAfter: Date.now() + 600_000 };
  k.sig = '0x' + sign(null, Buffer.from(sealKeyMessage(k)), identity).toString('hex');
  return { k, priv: kp.privateJwk };
}

test('a seal key signed by the identity key verifies in WebCrypto; tampering does not', async () => {
  const { k } = await advertised();
  assert.ok(await verifySealKey(identityHex, k));
  assert.ok(!(await verifySealKey(identityHex, { ...k, notAfter: k.notAfter + 1 })));
  assert.ok(!(await verifySealKey(identityHex, { ...k, kid: '0x' + '00'.repeat(8) })));
  assert.ok(!(await verifySealKey('0x' + '11'.repeat(32), k)));
});

test('sealing to the /v1/pubkey object names the key id; sealing to a string does not', async () => {
  const { k, priv } = await advertised();
  const a = await seal({ a: 1 }, k), b = await seal({ b: 2 }, k.publicKey);
  assert.equal(a.kid, k.kid); assert.equal(b.kid, undefined);
  assert.deepEqual(await open(a, priv), { a: 1 }); assert.deepEqual(await open(b, priv), { b: 2 });
});
