// NoirStark · sealed orders. X25519 ECDH → HKDF-SHA256 → AES-256-GCM.
// Runs unchanged in browsers and Node ≥ 20 (WebCrypto). The matcher publishes its
// X25519 public key; traders seal {intent, signature, viewKey} to it. Nobody on the
// wire, and nothing on chain, sees the order before it is crossed. The plaintext is
// padded to a 1024-byte bucket, so every envelope has the same length. The matcher's
// seal key is ephemeral and rotates; the identity key behind it is in sealkey.js.
const subtle = globalThis.crypto.subtle;
const te = new TextEncoder(), td = new TextDecoder();

export const b64 = {
  enc: (u8) => btoa(String.fromCharCode(...new Uint8Array(u8))),
  dec: (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)),
};

export async function generateSealKeypair() {
  const kp = await subtle.generateKey({ name: 'X25519' }, true, ['deriveBits']);
  const pub = new Uint8Array(await subtle.exportKey('raw', kp.publicKey));
  const priv = await subtle.exportKey('jwk', kp.privateKey);
  return { publicKey: b64.enc(pub), privateJwk: priv };
}

async function importPub(b64pub) {
  return subtle.importKey('raw', b64.dec(b64pub), { name: 'X25519' }, true, []);
}
async function importPriv(jwk) {
  return subtle.importKey('jwk', jwk, { name: 'X25519' }, true, ['deriveBits']);
}
async function aesKey(shared, salt, info) {
  const base = await subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: te.encode(info) },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

/** Plaintext bucket. Every payload is padded with spaces to a multiple of this
 *  before encryption, so the ciphertext length says nothing about the order:
 *  size digits, limit, expiry, pair, all look the same on the wire. JSON.parse
 *  ignores trailing whitespace, so open() needs no unpadding. */
export const BUCKET = 1024;

export function pad(json, bucket = BUCKET) {
  const n = te.encode(json).length;
  const target = Math.ceil(n / bucket) * bucket;
  return json + ' '.repeat(target - n);
}

/** Seal a JSON-serialisable payload to the matcher's current seal key.
 *  `recipient` is the base64 X25519 key, or the object GET /v1/pubkey returns
 *  ({ publicKey, kid, ... }); with the object the envelope names the key id, so
 *  the matcher opens it with that key and no other. Seal keys rotate (see
 *  sealkey.js): fetch /v1/pubkey right before sealing. */
export async function seal(payload, recipient) {
  const recipientPubB64 = typeof recipient === 'string' ? recipient : recipient.publicKey;
  const kid = typeof recipient === 'string' ? undefined : recipient.kid;
  const eph = await subtle.generateKey({ name: 'X25519' }, true, ['deriveBits']);
  const recipientKey = await importPub(recipientPubB64);
  const shared = await subtle.deriveBits({ name: 'X25519', public: recipientKey }, eph.privateKey, 256);
  const epk = new Uint8Array(await subtle.exportKey('raw', eph.publicKey));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await aesKey(shared, epk, 'noirstark/seal/v1');
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, key, te.encode(pad(JSON.stringify(payload))));
  return { v: 1, ...(kid ? { kid } : {}), epk: b64.enc(epk), iv: b64.enc(iv), ct: b64.enc(ct) };
}

/** Open a sealed envelope with the matcher's private key (JWK). */
export async function open(envelope, privateJwk) {
  if (envelope?.v !== 1) throw new Error('unknown envelope version');
  const priv = await importPriv(privateJwk);
  const epkRaw = b64.dec(envelope.epk);
  const epk = await subtle.importKey('raw', epkRaw, { name: 'X25519' }, true, []);
  const shared = await subtle.deriveBits({ name: 'X25519', public: epk }, priv, 256);
  const key = await aesKey(shared, epkRaw, 'noirstark/seal/v1');
  const pt = await subtle.decrypt({ name: 'AES-GCM', iv: b64.dec(envelope.iv) }, key, b64.dec(envelope.ct));
  return JSON.parse(td.decode(pt));
}

/** Random 128-bit hex, used for intent nonces and view keys. */
export function randomFelt() {
  const u = crypto.getRandomValues(new Uint8Array(16));
  return '0x' + [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
}
