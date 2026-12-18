// NoirStark MCP · pure helpers (no network). Tested in test/lib.test.js.
import { X128, x128ToPrice } from '../sdk/typedData.js';

export const SIDES = { buy: 0, sell: 1 };

/** "12.5" with 18 decimals → 12500000000000000000n. Rejects negatives and junk. */
export function toUnits(amount, decimals) {
  const s = String(amount).trim();
  if (!/^\d+(\.\d+)?$/.test(s)) throw new Error(`bad amount "${amount}"`);
  const [i, f = ''] = s.split('.');
  if (f.length > decimals) throw new Error(`"${amount}" has more than ${decimals} decimals`);
  return BigInt(i + f.padEnd(decimals, '0'));
}

/** 12500000000000000000n with 18 decimals → "12.5" (trailing zeros trimmed, at most `max` decimals). */
export function fromUnits(v, decimals, max = 6) {
  const b = BigInt(v);
  const s = b.toString().padStart(decimals + 1, '0');
  const ip = s.slice(0, s.length - decimals) || '0';
  let fp = decimals ? s.slice(-decimals) : '';
  fp = fp.slice(0, max).replace(/0+$/, '');
  return fp ? `${ip}.${fp}` : ip;
}

/** Worst acceptable price from the mid: buys accept up to mid·(1+bps), sells down to mid·(1−bps). */
export function limitFromMid(midX128, side, bps) {
  const m = BigInt(midX128), b = BigInt(bps);
  if (b < 0n || b > 10000n) throw new Error('slippage_bps must be 0..10000');
  return side === SIDES.buy ? m + (m * b) / 10000n : m - (m * b) / 10000n;
}

/** Quote amount a buy of `size` base can move at `pxX128` (what the allowance must cover). */
export function quoteFor(size, pxX128) {
  return (BigInt(size) * BigInt(pxX128)) >> 128n;
}

export function pricePretty(pxX128, pair, digits = 6) {
  return x128ToPrice(BigInt(pxX128), pair.base.decimals, pair.quote.decimals, digits);
}

/** Per-order caps: {"STRK":"100","ETH":"0.05",...} in human units of the base token. */
export function parseCaps(json, defaults) {
  if (!json) return defaults;
  let o; try { o = JSON.parse(json); } catch { throw new Error('NOIRSTARK_MAX_SIZE must be JSON like {"STRK":"100"}'); }
  return { ...defaults, ...o };
}

export function checkCap(size, pair, caps) {
  const cap = caps[pair.base.symbol];
  if (cap === undefined) return;
  if (BigInt(size) > toUnits(cap, pair.base.decimals)) {
    throw new Error(`refused: ${fromUnits(size, pair.base.decimals)} ${pair.base.symbol} is above the per-order cap of ${cap} ${pair.base.symbol} (NOIRSTARK_MAX_SIZE)`);
  }
}

export const hex = (v) => '0x' + BigInt(v).toString(16);
export const u256 = (v) => { const b = BigInt(v); return [hex(b & (X128 - 1n)), hex(b >> 128n)]; };
export const short = (h) => (h ? h.slice(0, 10) + '…' + h.slice(-4) : h);
