// NoirStark · calldata encoders for NoirSettlement (Cairo Serde layout).
const hex = (v) => '0x' + BigInt(v).toString(16);
const u256 = (v) => { const b = BigInt(v); return [hex(b & ((1n << 128n) - 1n)), hex(b >> 128n)]; };

/** Intent → 9 felts: trader, pair, side, max_size(2), limit_px_x128(2), expiry, nonce. */
export function encodeIntent(i) {
  return [hex(i.trader), hex(i.pair), hex(i.side), ...u256(i.maxSize), ...u256(i.limitPxX128), hex(i.expiry), hex(i.nonce)];
}
export function encodeArray(items) { return [hex(items.length), ...items.map(hex)]; }

/** Fill → buy intent, buy sig, sell intent, sell sig, size(2), price(2). */
export function encodeFill(f) {
  return [
    ...encodeIntent(f.buy), ...encodeArray(f.buySig),
    ...encodeIntent(f.sell), ...encodeArray(f.sellSig),
    ...u256(f.size), ...u256(f.priceX128),
  ];
}

/** settle_batch(batch_id, fills: Array<Fill>) */
export function encodeSettleBatch(batchId, fills) {
  return [hex(batchId), hex(fills.length), ...fills.flatMap(encodeFill)];
}

/** cancel_intent(intent) */
export function encodeCancelIntent(intent) { return encodeIntent(intent); }
