// Rotating seal keys. The key traders seal to is ephemeral: generated in memory, advertised for
// ROTATE_MS, kept one more period so envelopes sealed just before a rotation still open, then
// dropped. The long-lived secret in the environment never seals anything: it only derives the
// Ed25519 identity key that signs receipts and signs each ephemeral key, so a trader who pins
// receiptKey can check that the key in GET /v1/pubkey is ours. A seal key that leaks later opens
// nothing: it no longer exists.
import { createHash, sign, verify, createPublicKey } from 'node:crypto';
import { generateSealKeypair, open } from '../../sdk/seal.js';

export const SEALKEY_DOMAIN = 'noirstark/sealkey/v1';
export const sealKeyMessage = (k) => Buffer.from(`${SEALKEY_DOMAIN}|${k.publicKey}|${k.kid}|${k.notAfter}`, 'utf8');
export const kidOf = (publicKeyB64) => '0x' + createHash('sha256').update(Buffer.from(publicKeyB64, 'base64')).digest('hex').slice(0, 16);

export function verifySealKey(receiptPubHex, k) {
  const pub = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(receiptPubHex.replace(/^0x/, ''), 'hex').toString('base64url') }, format: 'jwk' });
  try { return kidOf(k.publicKey) === k.kid && verify(null, sealKeyMessage(k), pub, Buffer.from(String(k.sig).replace(/^0x/, ''), 'hex')); } catch { return false; }
}

export class SealRing {
  /** @param identity Ed25519 private key (KeyObject) that signs advertised keys. keep = previous keys still accepted. */
  constructor({ identity, rotateMs = 600_000, keep = 1, now = Date.now }) {
    this.identity = identity; this.rotateMs = rotateMs; this.keep = keep; this.now = now; this.keys = []; this.rotations = 0;
  }
  async rotate() {
    const kp = await generateSealKeypair();
    const k = { kid: kidOf(kp.publicKey), publicKey: kp.publicKey, privateJwk: kp.privateJwk, notBefore: this.now(), notAfter: this.now() + this.rotateMs };
    k.sig = '0x' + sign(null, sealKeyMessage(k), this.identity).toString('hex');
    this.keys.unshift(k);
    while (this.keys.length > this.keep + 1) { const old = this.keys.pop(); old.privateJwk = null; } // dropped: nothing opens its envelopes again
    this.rotations++;
    return k;
  }
  get current() { return this.keys[0]; }
  /** What GET /v1/pubkey serves: the public half, its id, its validity and the identity signature. */
  advertise() { const k = this.current; return { publicKey: k.publicKey, kid: k.kid, notAfter: k.notAfter, rotateMs: this.rotateMs, sig: k.sig }; }
  /** Open an envelope with the key it names, or with every key still held when it names none. */
  async open(env) {
    const cands = env?.kid ? this.keys.filter((k) => k.kid === env.kid) : this.keys;
    for (const k of cands) { try { return await open(env, k.privateJwk); } catch {} }
    throw new Error('stale seal key: fetch /v1/pubkey again');
  }
  /** Rotate on schedule. Returns a stop function. */
  start() { const t = setInterval(() => this.rotate().catch((e) => console.error(`[noir] rotate failed: ${e.message}`)), this.rotateMs); t.unref(); return () => clearInterval(t); }
}
