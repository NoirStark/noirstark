// First real cross on Starknet mainnet: noir-owner buys SIZE STRK, noir-operator sells SIZE STRK,
// both at the oracle mid, through the hosted matcher. One command, two local accounts.
//   node deploy/mainnet-cross.mjs            (SIZE=20 PAIR=STRK/USDC DRY_RUN=0 by default)
//   DRY_RUN=1 node deploy/mainnet-cross.mjs  (sign + verify everything, send nothing)
import { readFileSync } from 'node:fs';
import { RpcProvider, Account, typedData as TD } from 'starknet';
import { intentTypedData, x128ToPrice } from '../sdk/typedData.js';
import { seal, randomFelt } from '../sdk/seal.js';

const ROOT = new URL('..', import.meta.url).pathname;
const dep = JSON.parse(readFileSync(`${ROOT}deployments/mainnet.json`, 'utf8'));
const keys = JSON.parse(readFileSync(`${process.env.HOME}/.starknet_accounts/starknet_open_zeppelin_accounts.json`, 'utf8'))['alpha-mainnet'];
const RPC = process.env.STARKNET_RPC ?? dep.nodeUrl;
const MATCHER = process.env.MATCHER ?? 'https://matcher-production-5790583a.up.railway.app';
const CHAIN = '0x534e5f4d41494e';
const DRY = process.env.DRY_RUN === '1';
const SIZE = process.env.SIZE ?? '20';
const pair = dep.pairs.find((p) => p.symbol === (process.env.PAIR ?? 'STRK/USDC'));
if (!pair) throw new Error('unknown pair');
const { settlement } = dep.contracts;
const provider = new RpcProvider({ nodeUrl: RPC });
const mk = (n) => new Account({ provider, address: keys[n].address, signer: keys[n].private_key });
const buyer = mk('noir-owner'), seller = mk('noir-operator');
const log = (...a) => console.log('[cross]', ...a);
const u256 = (v) => ['0x' + (v & ((1n << 128n) - 1n)).toString(16), '0x' + (v >> 128n).toString(16)];
const rd = async (c, e, cd = []) => { const r = await provider.callContract({ contractAddress: c, entrypoint: e, calldata: cd }); return BigInt(r[0]) + (r[1] ? BigInt(r[1]) << 128n : 0n); };
const units = (s, d) => { const [i, f = ''] = s.split('.'); return BigInt(i + f.padEnd(d, '0').slice(0, d)); };
const fmt = (v, d, k = 6) => (Number(v) / 10 ** d).toFixed(k);

// 1. the mid the contract itself will use
const mid = await rd(settlement, 'reference_mid_x128', [pair.id]);
const size = units(SIZE, pair.base.decimals);
const quoteAmt = (size * mid) >> 128n;
log(pair.symbol, 'mid', x128ToPrice(mid, pair.base.decimals, pair.quote.decimals, 6), pair.quote.symbol, 'per', pair.base.symbol);
log('size', SIZE, pair.base.symbol, '≈', fmt(quoteAmt, pair.quote.decimals), pair.quote.symbol);

// 2. balances
const bq = await rd(pair.quote.address, 'balanceOf', [buyer.address]);
const sb = await rd(pair.base.address, 'balanceOf', [seller.address]);
log('buyer ', buyer.address.slice(0, 10) + '…', fmt(bq, pair.quote.decimals), pair.quote.symbol);
log('seller', seller.address.slice(0, 10) + '…', fmt(sb, pair.base.decimals), pair.base.symbol);
const need = quoteAmt + quoteAmt / 100n; // 1 % headroom for the band
// 2b. if the buyer has no quote token, swap SWAP_STRK (default 60) STRK for it on AVNU first
if (bq < need) {
  const SWAP = units(process.env.SWAP_STRK ?? '60', 18);
  const bs = await rd(pair.base.address, 'balanceOf', [buyer.address]);
  if (bs < SWAP + units('20', 18)) throw new Error(`buyer needs ${fmt(need, pair.quote.decimals)} ${pair.quote.symbol} or at least ${fmt(SWAP + units('20', 18), 18, 0)} STRK`);
  const u = new URL('https://starknet.api.avnu.fi/swap/v3/quotes');
  u.searchParams.set('sellTokenAddress', pair.base.address); u.searchParams.set('buyTokenAddress', pair.quote.address);
  u.searchParams.set('sellAmount', '0x' + SWAP.toString(16)); u.searchParams.set('takerAddress', buyer.address); u.searchParams.set('size', '1');
  const q = (await (await fetch(u)).json())[0];
  if (!q?.quoteId) throw new Error('avnu: no quote');
  log('avnu quote: sell', fmt(SWAP, 18, 0), 'STRK → ≈', fmt(BigInt(q.buyAmount), pair.quote.decimals), pair.quote.symbol, `(impact ${q.priceImpact ?? '?'}%)`);
  if (DRY) log('DRY: would swap on AVNU');
  else {
    const b = await (await fetch('https://starknet.api.avnu.fi/swap/v3/build', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ quoteId: q.quoteId, takerAddress: buyer.address, slippage: 0.01, includeApprove: true }) })).json();
    if (!Array.isArray(b.calls)) throw new Error('avnu build: ' + JSON.stringify(b).slice(0, 300));
    const tx = await buyer.execute(b.calls);
    await provider.waitForTransaction(tx.transaction_hash);
    log('swapped on AVNU', tx.transaction_hash);
    const nb = await rd(pair.quote.address, 'balanceOf', [buyer.address]);
    log('buyer now', fmt(nb, pair.quote.decimals), pair.quote.symbol);
    if (nb < need) throw new Error('still short after swap');
  }
}
if (sb < size && !DRY) throw new Error(`seller needs ${SIZE} ${pair.base.symbol}`);

// 3. intents, signed SNIP-12 by each account
const expiry = Math.floor(Date.now() / 1000) + 1800;
const intent = (trader, side) => ({ trader, pair: pair.id, side, maxSize: size.toString(), limitPxX128: (side === 0 ? mid + mid / 200n : mid - mid / 200n).toString(), expiry, nonce: randomFelt() });
const sign = async (acc, it) => {
  const td = intentTypedData(it, CHAIN);
  const sig = await acc.signMessage(td);
  const signature = Array.isArray(sig) ? sig.map((x) => '0x' + BigInt(x).toString(16)) : ['0x' + BigInt(sig.r).toString(16), '0x' + BigInt(sig.s).toString(16)];
  const h = TD.getMessageHash(td, acc.address);
  const onchain = await rd(settlement, 'intent_hash', [it.trader, it.pair, String(it.side), ...u256(BigInt(it.maxSize)), ...u256(BigInt(it.limitPxX128)), String(it.expiry), it.nonce]);
  if (onchain !== BigInt(h)) throw new Error('hash mismatch sdk vs contract');
  const ok = await provider.callContract({ contractAddress: acc.address, entrypoint: 'is_valid_signature', calldata: [h, String(signature.length), ...signature] });
  if (BigInt(ok[0]) !== 0x56414c4944n) throw new Error('signature rejected by account');
  return signature;
};
const buy = intent(buyer.address, 0), sell = intent(seller.address, 1);
const buySig = await sign(buyer, buy), sellSig = await sign(seller, sell);
log('both intents signed and verified against the contract hash');

// 4. allowances
const allow = async (acc, tok, amt) => {
  const cur = await rd(tok, 'allowance', [acc.address, settlement]);
  if (cur >= amt) return log('allowance ok', acc.address.slice(0, 10) + '…');
  if (DRY) return log('DRY: would approve', acc.address.slice(0, 10) + '…');
  const tx = await acc.execute({ contractAddress: tok, entrypoint: 'approve', calldata: [settlement, ...u256(amt)] });
  await provider.waitForTransaction(tx.transaction_hash); log('approved', tx.transaction_hash);
};
await allow(buyer, pair.quote.address, need);
await allow(seller, pair.base.address, size);

// 5. seal to the matcher
const pub = await (await fetch(`${MATCHER}/v1/pubkey`)).json();
if (pub.mode !== 'account' || pub.chainId !== CHAIN) throw new Error(`matcher is ${pub.mode} on ${pub.chainId}`);
const post = async (it, signature) => {
  const viewKey = randomFelt();
  const env = await seal({ intent: it, signature, viewKey }, pub.publicKey);
  if (DRY) return { id: 'dry', viewKey };
  const r = await fetch(`${MATCHER}/v1/orders`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(env) });
  const j = await r.json(); if (!r.ok) throw new Error('matcher refused: ' + j.error);
  return { id: j.id, viewKey, nextBatchIn: j.nextBatchIn };
};
const b = await post(buy, buySig), s = await post(sell, sellSig);
if (DRY) { log('DRY run complete: nothing sent'); process.exit(0); }
log('sealed buy', b.id, 'sell', s.id, 'next batch in', b.nextBatchIn, 'ms');

// 6. wait for the cross
const t0 = Date.now();
while (Date.now() - t0 < 180_000) {
  await new Promise((r) => setTimeout(r, 5000));
  const st = await (await fetch(`${MATCHER}/v1/orders/${b.id}?view=${b.viewKey}`)).json();
  if (st.fills?.length) {
    const batches = await (await fetch(`${MATCHER}/v1/batches`)).json();
    const bt = batches.find((x) => x.batchId === st.fills[0].batchId);
    log('CROSSED', fmt(BigInt(st.fills[0].size), pair.base.decimals, 2), pair.base.symbol, 'at', x128ToPrice(BigInt(st.fills[0].priceX128), pair.base.decimals, pair.quote.decimals, 6));
    log('tx', bt?.txHash, '→ https://voyager.online/tx/' + bt?.txHash);
    process.exit(0);
  }
  process.stdout.write('.');
}
throw new Error('no cross within 3 min; check matcher logs');
