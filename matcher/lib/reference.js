// NoirStark · reference mid. The pool prices nothing itself; it borrows the mid
// from venues that do. Providers: 'ekubo' (oracle extension via starknet_call),
// 'avnu' (aggregator quote, both directions, midpoint), 'fixed' (tests / demo).
import { hash } from 'starknet';
import { priceToX128, X128 } from '../../sdk/typedData.js';

const RPC = process.env.STARKNET_RPC ?? 'https://starknet-mainnet.public.blastapi.io/rpc/v0_8';
// Ekubo oracle extension (mainnet). Verify against docs.ekubo.org before relying on it.
export const EKUBO_ORACLE = process.env.EKUBO_ORACLE ?? '0x005e470ff654d834983a46b8f29dfa99963d5044b993cb7b9c92243a69dab38f';

async function rpc(method, params) {
  const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${JSON.stringify(j.error)}`);
  return j.result;
}

export async function ekuboMid(pair, period = 60) {
  const res = await rpc('starknet_call', [{
    contract_address: EKUBO_ORACLE,
    entry_point_selector: hash.getSelectorFromName('get_price_x128_over_last'),
    calldata: [pair.base.address, pair.quote.address, '0x' + period.toString(16)],
  }, 'latest']);
  return BigInt(res[0]) + (BigInt(res[1]) << 128n);
}

/** AVNU aggregator (routes through Ekubo et al.): two-way quote for `refSizeBase`, midpoint. */
export async function avnuMid(pair) {
  const unit = 10n ** BigInt(pair.base.decimals);
  const sellBase = toUnits(pair.refSizeBase ?? '1', pair.base.decimals);
  const q = async (sell, buy, amt) => {
    const u = new URL('https://starknet.api.avnu.fi/swap/v2/quotes');
    u.searchParams.set('sellTokenAddress', sell); u.searchParams.set('buyTokenAddress', buy);
    u.searchParams.set('sellAmount', '0x' + amt.toString(16)); u.searchParams.set('size', '1');
    const r = await fetch(u); if (!r.ok) throw new Error(`avnu ${r.status}`);
    const best = (await r.json())[0];
    if (!best?.buyAmount) throw new Error('avnu: no quote');
    return BigInt(best.buyAmount);
  };
  const askQuote = await q(pair.base.address, pair.quote.address, sellBase);     // base → quote
  const askX128 = (askQuote * X128) / sellBase;
  const bidBase = await q(pair.quote.address, pair.base.address, askQuote);      // quote → base, same notional
  const bidX128 = bidBase === 0n ? askX128 : (askQuote * X128) / bidBase;
  void unit;
  return (askX128 + bidX128) / 2n;
}

export function toUnits(s, dec) { const [i, f = ''] = String(s).split('.'); return BigInt(i + f.padEnd(dec, '0').slice(0, dec)); }

export function fixedMid(pair) {
  return priceToX128(pair.demoPrice ?? '1', pair.base.decimals, pair.quote.decimals);
}

export async function referenceMid(pair, provider = process.env.REFERENCE ?? 'avnu') {
  if (provider === 'ekubo') return ekuboMid(pair);
  if (provider === 'avnu') return avnuMid(pair);
  return fixedMid(pair);
}
