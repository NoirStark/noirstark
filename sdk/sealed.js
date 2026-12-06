// NoirStark · STRK20 path. Sealed intents are funded through the privacy pool under a
// commitment; no account signature is involved. Mirrors contracts/src/anonymizer.cairo.
import { hash, shortString } from 'starknet';

const hex = (v) => (typeof v === 'string' && v.startsWith('${')) ? v : '0x' + BigInt(v).toString(16); // wallet placeholders pass through
const u256 = (v) => { const b = BigInt(v); return [hex(b & ((1n << 128n) - 1n)), hex(b >> 128n)]; };
const tag = (s) => shortString.encodeShortString(s);

export const OP = { DEPOSIT: 0, CLAIM: 1, REFUND: 2 };

/** key = poseidon('NoirStark.key', secret). The secret stays with the trader. */
export function keyOf(secret) {
  return hash.computePoseidonHashOnElements([tag('NoirStark.key'), hex(secret)]);
}

/** poseidon('NoirStark.intent.v1', pair, side, max_size(lo,hi), limit(lo,hi), expiry, key) */
export function commitmentOf(i) {
  return hash.computePoseidonHashOnElements([
    tag('NoirStark.intent.v1'), hex(i.pair), hex(i.side), ...u256(i.maxSize), ...u256(i.limitPxX128), hex(i.expiry), hex(i.key),
  ]);
}

/** SealedIntent → 8 felts */
export function encodeSealedIntent(i) {
  return [hex(i.pair), hex(i.side), ...u256(i.maxSize), ...u256(i.limitPxX128), hex(i.expiry), hex(i.key)];
}
const ZERO_INTENT = { pair: 0, side: 0, maxSize: 0, limitPxX128: 0, expiry: 0, key: 0 };

/** privacy_invoke calldata: op, commitment, token, amount, intent(8), secret, note_base, note_quote */
export function encodePrivacyInvoke({ op, commitment = 0, token = 0, amount = 0, intent = ZERO_INTENT, secret = 0, noteBase = 0, noteQuote = 0 }) {
  return [hex(op), hex(commitment), hex(token), hex(amount), ...encodeSealedIntent(intent), hex(secret), hex(noteBase), hex(noteQuote)];
}

/** Wallet-API actions for a deposit: the pool withdraws `amount` of `token` to the helper under `commitment`. */
export function depositActions({ helper, token, amount, commitment }) {
  return [
    { type: 'invoke', contract: helper, calldata: encodePrivacyInvoke({ op: OP.DEPOSIT, commitment, token, amount }) },
  ];
}

/** Wallet-API actions for a claim: two open notes (base, quote) then the invoke that fills them. */
export function claimActions({ helper, base, quote, commitment, secret, recipient }) {
  return [
    { type: 'transfer', token: base, amount: 'OPEN', recipient },
    { type: 'transfer', token: quote, amount: 'OPEN', recipient },
    { type: 'invoke', contract: helper, calldata: encodePrivacyInvoke({ op: OP.CLAIM, commitment, secret, noteBase: '${openNoteIds[0]}', noteQuote: '${openNoteIds[1]}' }) },
  ];
}

/** Refund after expiry needs the full intent (the chain may never have seen it). */
export function refundActions({ helper, base, quote, intent, secret, recipient }) {
  return [
    { type: 'transfer', token: base, amount: 'OPEN', recipient },
    { type: 'transfer', token: quote, amount: 'OPEN', recipient },
    { type: 'invoke', contract: helper, calldata: encodePrivacyInvoke({ op: OP.REFUND, commitment: commitmentOf(intent), intent, secret, noteBase: '${openNoteIds[0]}', noteQuote: '${openNoteIds[1]}' }) },
  ];
}

/** settle_batch(batch_id, fills: Array<SealedFill{buy, sell, size, price}>) */
export function encodeSettleSealedBatch(batchId, fills) {
  return [hex(batchId), hex(fills.length), ...fills.flatMap((f) => [...encodeSealedIntent(f.buy), ...encodeSealedIntent(f.sell), ...u256(f.size), ...u256(f.priceX128)])];
}

export const STRK20 = {
  mainnet: { pool: '0x040337b1af3c663e86e333bab5a4b28da8d4652a15a69beee2b677776ffe812a' },
  sepolia: { pool: '0x0254a6b2997ef52e9f830ce1f543f6b29768295e8d17e2267d672c552cfe0d91' },
};
