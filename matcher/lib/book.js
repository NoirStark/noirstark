// In-memory sealed book. Orders are opened at intake and kept only in RAM.
import { createHash } from 'node:crypto';

export class Book {
  constructor() { this.orders = new Map(); this.byHash = new Map(); this.batches = []; }
  /** One intent hash, one order: a replayed envelope is refused instead of resting twice. */
  add(order) {
    if (this.byHash.has(order.hash)) throw new Error('duplicate');
    this.orders.set(order.id, order); this.byHash.set(order.hash, order.id); return order;
  }
  get(id) { return this.orders.get(id); }
  live(now = Math.floor(Date.now() / 1000)) {
    return [...this.orders.values()].filter((o) => !o.cancelled && BigInt(o.remaining) > 0n && Number(o.intent.expiry) > now);
  }
  /** Marks the order cancelled and returns it (false if unknown or wrong view key). */
  cancel(id, viewKey) {
    const o = this.orders.get(id);
    if (!o || !sameKey(o.viewKey, viewKey)) return false;
    o.cancelled = true; return o;
  }
  status(id, viewKey) {
    const o = this.orders.get(id);
    if (!o || !sameKey(o.viewKey, viewKey)) return null;
    return { id, pair: o.pair, side: o.intent.side, maxSize: String(o.intent.maxSize), remaining: String(o.remaining), cancelled: !!o.cancelled, window: o.window ?? null, fills: o.fills ?? [] };
  }
  sweep(now = Math.floor(Date.now() / 1000)) {
    for (const [id, o] of this.orders) if (Number(o.intent.expiry) + 3600 < now) { this.orders.delete(id); this.byHash.delete(o.hash); }
  }
}

export function sameKey(a, b) {
  if (!a || !b) return false;
  const ha = createHash('sha256').update(String(a)).digest(), hb = createHash('sha256').update(String(b)).digest();
  let d = 0; for (let i = 0; i < ha.length; i++) d |= ha[i] ^ hb[i];
  return d === 0;
}
