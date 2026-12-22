// Verify a window receipt from POST /v1/orders with the matcher's receiptKey (GET /v1/pubkey).
// Ed25519 over utf8 "noirstark/receipt/v1|<hash>|<receivedAt>|<window>". Runs in browsers and Node ≥ 20.
const subtle = globalThis.crypto.subtle;
const hexToU8 = (h) => Uint8Array.from(h.replace(/^0x/, '').match(/../g), (x) => parseInt(x, 16));
export const receiptMessage = (r) => new TextEncoder().encode(`noirstark/receipt/v1|${r.hash}|${r.receivedAt}|${r.window}`);
export async function verifyReceipt(receiptKeyHex, receipt) {
  try {
    const key = await subtle.importKey('raw', hexToU8(receiptKeyHex), { name: 'Ed25519' }, false, ['verify']);
    return await subtle.verify({ name: 'Ed25519' }, key, hexToU8(receipt.sig), receiptMessage(receipt));
  } catch { return false; }
}
