// Rotating seal keys. GET /v1/pubkey serves an ephemeral X25519 key with its id (kid), its
// validity (notAfter, ms) and an Ed25519 signature by the matcher's identity key (receiptKey,
// the same key that signs window receipts). Pin receiptKey once, then verify every seal key
// against it before sealing. Runs in browsers and Node ≥ 20.
const subtle = globalThis.crypto.subtle;
const hexToU8 = (h) => Uint8Array.from(h.replace(/^0x/, '').match(/../g), (x) => parseInt(x, 16));
export const SEALKEY_DOMAIN = 'noirstark/sealkey/v1';
export const sealKeyMessage = (k) => new TextEncoder().encode(`${SEALKEY_DOMAIN}|${k.publicKey}|${k.kid}|${k.notAfter}`);
/** kid = first 8 bytes of sha256(raw public key), 0x-hex. */
export async function kidOf(publicKeyB64) {
  const raw = Uint8Array.from(atob(publicKeyB64), (c) => c.charCodeAt(0));
  const h = new Uint8Array(await subtle.digest('SHA-256', raw));
  return '0x' + [...h.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
/** True when `pubkey` (the /v1/pubkey body) is a seal key signed by `receiptKeyHex` and its kid matches. */
export async function verifySealKey(receiptKeyHex, pubkey) {
  try {
    if ((await kidOf(pubkey.publicKey)) !== pubkey.kid) return false;
    const key = await subtle.importKey('raw', hexToU8(receiptKeyHex), { name: 'Ed25519' }, false, ['verify']);
    return await subtle.verify({ name: 'Ed25519' }, key, hexToU8(pubkey.sig), sealKeyMessage(pubkey));
  } catch { return false; }
}
