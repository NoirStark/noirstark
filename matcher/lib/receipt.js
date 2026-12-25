// Window receipts. Every accepted order gets a small signed statement from the matcher:
// "I received intent <hash> at <receivedAt>, while the window committed to <window> was open."
// The signing key is Ed25519, derived from the sealing key so it is stable across restarts
// without a second secret. The public key is served by GET /v1/pubkey as receiptKey.
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';

const PKCS8_ED25519 = Buffer.from('302e020100300506032b657004220420', 'hex');
export const RECEIPT_DOMAIN = 'noirstark/receipt/v1';

/** Ed25519 private key whose 32-byte seed is sha256(domain ‖ seal private scalar). */
export function receiptKeyFrom(sealPrivateJwk) {
  const seed = createHash('sha256').update(RECEIPT_DOMAIN).update(Buffer.from(sealPrivateJwk.d, 'base64url')).digest();
  return createPrivateKey({ key: Buffer.concat([PKCS8_ED25519, seed]), format: 'der', type: 'pkcs8' });
}
/** Raw 32-byte public key, 0x-hex. */
export function receiptPublicHex(priv) { return '0x' + Buffer.from(createPublicKey(priv).export({ format: 'jwk' }).x, 'base64url').toString('hex'); }

// Cancel receipts: "I stopped crossing intent <hash> at <cancelledAt>, while the window committed to <window> was open."
export const CANCEL_DOMAIN = 'noirstark/cancel/v1';
export const cancelMessage = (r) => Buffer.from(`${CANCEL_DOMAIN}|${r.hash}|${r.cancelledAt}|${r.window}`, 'utf8');
export function signCancel(priv, { hash, cancelledAt, window }) {
  const r = { hash, cancelledAt, window };
  return { ...r, sig: '0x' + sign(null, cancelMessage(r), priv).toString('hex') };
}
export function verifyCancel(pubHex, r) {
  const pub = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(pubHex.replace(/^0x/, ''), 'hex').toString('base64url') }, format: 'jwk' });
  try { return verify(null, cancelMessage(r), pub, Buffer.from(String(r.sig).replace(/^0x/, ''), 'hex')); } catch { return false; }
}

// Close receipts: "the window committed to <commit> (seed <seed>) opened at <openedAt>, closed at <closedAt>
// and settled <txs>." Signed once per close, served in /v1/draw.revealed. txs = settled tx hashes joined
// by ',' or '-' when nothing crossed. Ties every window receipt and cancel receipt to a close the
// matcher cannot later deny or move.
export const CLOSE_DOMAIN = 'noirstark/close/v1';
export const closeMessage = (d) => Buffer.from(`${CLOSE_DOMAIN}|${d.commit}|${d.seed}|${d.openedAt}|${d.closedAt}|${d.txs}`, 'utf8');
export function signClose(priv, { commit, seed, waitMs, openedAt, closedAt, txs }) {
  const d = { commit, seed, waitMs, openedAt, closedAt, txs: txs || '-' };
  return { ...d, sig: '0x' + sign(null, closeMessage(d), priv).toString('hex') };
}
export function verifyClose(pubHex, d) {
  const pub = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(pubHex.replace(/^0x/, ''), 'hex').toString('base64url') }, format: 'jwk' });
  try { return verify(null, closeMessage(d), pub, Buffer.from(String(d.sig).replace(/^0x/, ''), 'hex')); } catch { return false; }
}

export const receiptMessage = (r) => Buffer.from(`${RECEIPT_DOMAIN}|${r.hash}|${r.receivedAt}|${r.window}`, 'utf8');

export function signReceipt(priv, { hash, receivedAt, window }) {
  const r = { hash, receivedAt, window };
  return { ...r, sig: '0x' + sign(null, receiptMessage(r), priv).toString('hex') };
}
export function verifyReceipt(pubHex, r) {
  const pub = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(pubHex.replace(/^0x/, ''), 'hex').toString('base64url') }, format: 'jwk' });
  try { return verify(null, receiptMessage(r), pub, Buffer.from(String(r.sig).replace(/^0x/, ''), 'hex')); } catch { return false; }
}
