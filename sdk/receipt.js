// Verify receipts with the matcher's receiptKey (GET /v1/pubkey). Runs in browsers and Node ≥ 20.
// Window receipt (POST /v1/orders): Ed25519 over utf8 "noirstark/receipt/v1|<hash>|<receivedAt>|<window>".
// Cancel receipt (POST /v1/orders/:id/cancel): Ed25519 over utf8 "noirstark/cancel/v1|<hash>|<cancelledAt>|<window>".
// Close receipt (GET /v1/draw, revealed[]): Ed25519 over utf8 "noirstark/close/v1|<commit>|<seed>|<openedAt>|<closedAt>|<txs>".
const subtle = globalThis.crypto.subtle;
const hexToU8 = (h) => Uint8Array.from(h.replace(/^0x/, '').match(/../g), (x) => parseInt(x, 16));
export const receiptMessage = (r) => new TextEncoder().encode(`noirstark/receipt/v1|${r.hash}|${r.receivedAt}|${r.window}`);
export const closeMessage = (d) => new TextEncoder().encode(`noirstark/close/v1|${d.commit}|${d.seed}|${d.openedAt}|${d.closedAt}|${d.txs}`);
export const cancelMessage = (r) => new TextEncoder().encode(`noirstark/cancel/v1|${r.hash}|${r.cancelledAt}|${r.window}`);
async function check(receiptKeyHex, sig, msg) {
  try {
    const key = await subtle.importKey('raw', hexToU8(receiptKeyHex), { name: 'Ed25519' }, false, ['verify']);
    return await subtle.verify({ name: 'Ed25519' }, key, hexToU8(sig), msg);
  } catch { return false; }
}
export const verifyReceipt = (receiptKeyHex, r) => check(receiptKeyHex, r?.sig, receiptMessage(r ?? {}));
export const verifyCancelReceipt = (receiptKeyHex, r) => check(receiptKeyHex, r?.sig, cancelMessage(r ?? {}));
export const verifyCloseReceipt = (receiptKeyHex, d) => check(receiptKeyHex, d?.sig, closeMessage(d ?? {}));
