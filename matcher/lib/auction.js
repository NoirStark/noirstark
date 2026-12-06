// NoirStark · midpoint batch auction (browser- and Node-compatible, no deps).
//
// Every batch: all eligible buys and sells cross at ONE price, the external
// reference mid. There is no price discovery inside the pool, so there is nothing
// to front-run and no information in a fill except that it happened.
//
// Eligibility: buy.limit ≥ mid, sell.limit ≤ mid, not expired, remaining > 0.
// Allocation: the lighter side is filled in full; the heavier side is filled
// pro-rata on remaining size (floor), and the rounding remainder goes to the
// earliest-arrived orders one unit at a time so totals match exactly.

export const SIDE = { BUY: 0, SELL: 1 };
const sameTrader = (a, b) => (a.trader && b.trader) ? a.trader.toLowerCase() === b.trader.toLowerCase() : (a.key && b.key) ? a.key === b.key : false;

export function eligible(orders, midX128, now) {
  const buys = [], sells = [];
  for (const o of orders) {
    const rem = BigInt(o.remaining ?? o.intent.maxSize);
    if (rem <= 0n) continue;
    if (Number(o.intent.expiry) <= now) continue;
    const lim = BigInt(o.intent.limitPxX128);
    if (Number(o.intent.side) === SIDE.BUY && lim >= midX128) buys.push({ ...o, remaining: rem });
    if (Number(o.intent.side) === SIDE.SELL && lim <= midX128) sells.push({ ...o, remaining: rem });
  }
  const byTime = (a, b) => (a.receivedAt ?? 0) - (b.receivedAt ?? 0);
  buys.sort(byTime); sells.sort(byTime);
  return { buys, sells };
}

/** Pro-rata allocation of `total` across orders by `remaining`; exact. */
export function allocate(orders, total) {
  const sum = orders.reduce((s, o) => s + o.remaining, 0n);
  if (sum === 0n || total === 0n) return orders.map(() => 0n);
  if (total >= sum) return orders.map((o) => o.remaining);
  const alloc = orders.map((o) => (o.remaining * total) / sum);
  let left = total - alloc.reduce((s, a) => s + a, 0n);
  for (let i = 0; left > 0n; i = (i + 1) % orders.length) {
    if (alloc[i] < orders[i].remaining) { alloc[i] += 1n; left -= 1n; }
  }
  return alloc;
}

/**
 * Cross one batch. Returns { priceX128, fills[], matchedBase, buyDemand, sellSupply }.
 * A fill pairs exactly one buyer with one seller (what the contract settles).
 */
export function cross(orders, midX128, now = Math.floor(Date.now() / 1000), opts = {}) {
  const mid = BigInt(midX128);
  const { buys, sells } = eligible(orders, mid, now);
  const buyDemand = buys.reduce((s, o) => s + o.remaining, 0n);
  const sellSupply = sells.reduce((s, o) => s + o.remaining, 0n);
  const matched = buyDemand < sellSupply ? buyDemand : sellSupply;
  const minFill = BigInt(opts.minFill ?? 0);
  const result = { priceX128: mid, fills: [], matchedBase: matched, buyDemand, sellSupply };
  if (matched === 0n) return result;

  const buyAlloc = allocate(buys, matched);
  const sellAlloc = allocate(sells, matched);

  // zip allocations into pairwise fills (two-pointer walk)
  let bi = 0, si = 0, bLeft = buyAlloc[0] ?? 0n, sLeft = sellAlloc[0] ?? 0n;
  while (bi < buys.length && si < sells.length) {
    if (bLeft === 0n) { bi++; bLeft = buyAlloc[bi] ?? 0n; continue; }
    if (sLeft === 0n) { si++; sLeft = sellAlloc[si] ?? 0n; continue; }
    const size = bLeft < sLeft ? bLeft : sLeft;
    const b = buys[bi], s = sells[si];
    if (sameTrader(b.intent, s.intent)) {
      // never cross a trader with themselves: skip the smaller leg this round
      if (bLeft <= sLeft) { bi++; bLeft = buyAlloc[bi] ?? 0n; } else { si++; sLeft = sellAlloc[si] ?? 0n; }
      continue;
    }
    if (size >= minFill) {
      result.fills.push({
        buy: b.intent, buySig: b.signature, buyId: b.id,
        sell: s.intent, sellSig: s.signature, sellId: s.id,
        size, priceX128: mid,
      });
    }
    bLeft -= size; sLeft -= size;
  }
  result.matchedBase = result.fills.reduce((s, f) => s + f.size, 0n);
  return result;
}

/** Apply fills back onto the live book (mutates `remaining`). */
export function applyFills(book, fills) {
  for (const f of fills) {
    const b = book.get(f.buyId), s = book.get(f.sellId);
    if (b) b.remaining = BigInt(b.remaining) - f.size;
    if (s) s.remaining = BigInt(s.remaining) - f.size;
  }
}
