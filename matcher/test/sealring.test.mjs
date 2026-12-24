import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SealRing, verifySealKey, kidOf } from '../lib/sealring.js';
import { receiptKeyFrom, receiptPublicHex } from '../lib/receipt.js';
import { generateSealKeypair, seal } from '../../sdk/seal.js';

async function ring(opts = {}) {
  const identity = receiptKeyFrom((await generateSealKeypair()).privateJwk);
  const r = new SealRing({ identity, rotateMs: 1000, ...opts }); await r.rotate();
  return { r, pub: receiptPublicHex(identity) };
}

test('advertised key is signed by the identity key and carries its own id', async () => {
  const { r, pub } = await ring();
  const a = r.advertise();
  assert.equal(a.kid, kidOf(a.publicKey));
  assert.ok(verifySealKey(pub, a));
  assert.ok(!verifySealKey(pub, { ...a, notAfter: a.notAfter + 1 }));
  assert.ok(!verifySealKey(pub, { ...a, publicKey: (await generateSealKeypair()).publicKey }));
  const other = receiptPublicHex(receiptKeyFrom((await generateSealKeypair()).privateJwk));
  assert.ok(!verifySealKey(other, a));
});

test('envelopes open with the current key and with the previous one, not with a dropped one', async () => {
  const { r } = await ring();
  const k0 = r.advertise();
  const env0 = await seal({ hello: 0 }, k0);
  assert.equal(env0.kid, k0.kid);
  assert.deepEqual(await r.open(env0), { hello: 0 });
  await r.rotate();
  assert.notEqual(r.advertise().kid, k0.kid);
  assert.deepEqual(await r.open(env0), { hello: 0 }); // previous key still held
  const env1 = await seal({ hello: 1 }, r.advertise());
  await r.rotate();
  await assert.rejects(r.open(env0), /stale seal key/); // two rotations later: gone
  assert.deepEqual(await r.open(env1), { hello: 1 });
  assert.equal(r.keys.length, 2);
  assert.ok(r.keys.every((k) => k.privateJwk));
});

test('an envelope without kid is tried against every held key', async () => {
  const { r } = await ring();
  const env = await seal({ x: 1 }, r.advertise().publicKey);
  assert.equal(env.kid, undefined);
  await r.rotate();
  assert.deepEqual(await r.open(env), { x: 1 });
});

test('the identity secret opens nothing', async () => {
  const idSeal = await generateSealKeypair();
  const identity = receiptKeyFrom(idSeal.privateJwk);
  const r = new SealRing({ identity, rotateMs: 1000 }); await r.rotate();
  const env = await seal({ x: 1 }, idSeal.publicKey);
  await assert.rejects(r.open(env), /stale seal key/);
});
