#!/usr/bin/env node
// NoirStark MCP server · stdio. Gives an AI agent the dark pool as tools:
// read the pairs, the oracle mid and the settled batches; prepare, sign, seal and
// place an order; follow or cancel it with its view key. The order is sealed in
// this process to the matcher's X25519 key, so the model that asked for it, the
// transport and the chain never see it before it is crossed.
//
// env  STARKNET_ACCOUNT, STARKNET_PRIVATE_KEY  account that signs and whose tokens move (omit → read-only)
//      STARKNET_RPC                            default: deployments/mainnet.json nodeUrl
//      NOIRSTARK_MATCHER                       default: the hosted matcher
//      NOIRSTARK_MAX_SIZE                      per-order caps, JSON {"STRK":"100","ETH":"0.05","WBTC":"0.002","USDC":"0","USDT":"0"}
import { readFileSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { RpcProvider, Account, typedData as TD } from 'starknet';
import { intentTypedData } from '../sdk/typedData.js';
import { seal, randomFelt } from '../sdk/seal.js';
import { verifySealKey } from '../sdk/sealkey.js';
import { SIDES, toUnits, fromUnits, limitFromMid, quoteFor, pricePretty, parseCaps, checkCap, hex, u256, short } from './lib.js';

const ROOT = new URL('..', import.meta.url).pathname;
const dep = JSON.parse(readFileSync(`${ROOT}deployments/mainnet.json`, 'utf8'));
const MATCHER = (process.env.NOIRSTARK_MATCHER ?? 'https://matcher-production-5790583a.up.railway.app').replace(/\/$/, '');
const RPC = process.env.STARKNET_RPC ?? dep.nodeUrl;
const CHAIN = await (async () => { const r = await (await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'starknet_chainId', params: [] }) })).json(); return '0x' + BigInt(r.result).toString(16); })(); // whatever the node says, never a constant
const SETTLEMENT = dep.contracts.settlement;
const VOYAGER = 'https://voyager.online/tx/';
const CAPS = parseCaps(process.env.NOIRSTARK_MAX_SIZE, { STRK: '100', ETH: '0.05', WBTC: '0.002', USDC: '0', USDT: '0' });

const provider = new RpcProvider({ nodeUrl: RPC });
const account = process.env.STARKNET_ACCOUNT && process.env.STARKNET_PRIVATE_KEY
  ? new Account({ provider, address: process.env.STARKNET_ACCOUNT, signer: process.env.STARKNET_PRIVATE_KEY })
  : null;

// ---- helpers --------------------------------------------------------------------------------
const api = async (path, init) => {
  const r = await fetch(`${MATCHER}${path}`, init);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`matcher ${r.status}: ${j.error ?? 'error'}`);
  return j;
};
const call = async (contractAddress, entrypoint, calldata = []) => provider.callContract({ contractAddress, entrypoint, calldata });
const readU256 = async (c, e, cd) => { const r = await call(c, e, cd); return BigInt(r[0]) + (r[1] ? BigInt(r[1]) << 128n : 0n); };
let pairsCache;
const pairs = async () => (pairsCache ??= await api('/v1/pairs'));
const findPair = async (symbol) => {
  const p = (await pairs()).find((x) => x.symbol.toUpperCase() === String(symbol).toUpperCase().replace('-', '/'));
  if (!p) throw new Error(`unknown pair "${symbol}". Pairs: ${(await pairs()).map((x) => x.symbol).join(', ')}`);
  return p;
};
const needAccount = () => { if (!account) throw new Error('read-only: set STARKNET_ACCOUNT and STARKNET_PRIVATE_KEY to trade'); return account; };
const text = (o) => ({ content: [{ type: 'text', text: typeof o === 'string' ? o : JSON.stringify(o, null, 2) }] });
const fail = (e) => ({ isError: true, content: [{ type: 'text', text: e?.message ?? String(e) }] });
const wrap = (fn) => async (a) => { try { return text(await fn(a ?? {})); } catch (e) { return fail(e); } };

/** Build the intent and everything the agent should know before signing. */
async function prepare({ pair: sym, side: sideName, size, limit_price, slippage_bps = 50, expiry_minutes = 30 }) {
  const pair = await findPair(sym);
  const side = SIDES[sideName];
  const sizeU = toUnits(size, pair.base.decimals);
  if (sizeU < BigInt(pair.minFillBase)) throw new Error(`size below minimum fill ${fromUnits(pair.minFillBase, pair.base.decimals)} ${pair.base.symbol}`);
  checkCap(sizeU, pair, CAPS);
  const mid = await readU256(SETTLEMENT, 'reference_mid_x128', [pair.id]);
  let limit;
  if (limit_price !== undefined) {
    const { priceToX128 } = await import('../sdk/typedData.js');
    limit = priceToX128(String(limit_price), pair.base.decimals, pair.quote.decimals);
    if (side === SIDES.buy && limit < mid) throw new Error(`limit ${limit_price} is below the mid ${pricePretty(mid, pair)}: a buy at that limit cannot cross this batch`);
    if (side === SIDES.sell && limit > mid) throw new Error(`limit ${limit_price} is above the mid ${pricePretty(mid, pair)}: a sell at that limit cannot cross this batch`);
  } else limit = limitFromMid(mid, side, slippage_bps);
  const expiry = Math.floor(Date.now() / 1000) + Math.round(expiry_minutes * 60);
  const quote = quoteFor(sizeU, side === SIDES.buy ? limit : mid);
  const spend = side === SIDES.buy ? { token: pair.quote, amount: quote } : { token: pair.base, amount: sizeU };
  const intent = account ? { trader: account.address, pair: pair.id, side, maxSize: sizeU.toString(), limitPxX128: limit.toString(), expiry, nonce: randomFelt() } : null;
  return { pair, side, sizeU, mid, limit, expiry, quote, spend, intent };
}

async function allowance(token, amount) {
  const acc = needAccount();
  const cur = await readU256(token.address, 'allowance', [acc.address, SETTLEMENT]);
  const bal = await readU256(token.address, 'balanceOf', [acc.address]);
  return { current: cur, balance: bal, enough: cur >= amount, funded: bal >= amount };
}

// ---- server ---------------------------------------------------------------------------------
const server = new McpServer({ name: 'noirstark', version: '0.1.0' }, {
  instructions: 'NoirStark is a midpoint dark pool on Starknet mainnet. Orders are sealed to the matcher, crossed about every 60 s at the oracle mid (the exact second of each cross is drawn from a seed committed before the window opens and revealed after the close, see GET /v1/draw; it is never published while the window is open), and re-verified by the settlement contract. Use prepare_order before place_order, keep the view_key that place_order returns (it is the only way to read or cancel the order), and never place an order above what the trader asked for.',
});

server.registerTool('health', { title: 'Matcher health', description: 'Is the matcher up, what chain and mode, settled batches since the process started, batch period and jitter in ms. It never says how many intents are resting, nor when the next cross closes.' },
  wrap(async () => {
    const [h, k] = await Promise.all([api('/v1/health'), api('/v1/pubkey')]);
    return { ...h, chainId: k.chainId, mode: k.mode, settlement: k.helper, matcher: MATCHER, account: account ? account.address : 'read-only', caps: CAPS };
  }));

server.registerTool('pairs', { title: 'Pairs', description: 'The pairs the pool crosses, with token addresses, decimals and minimum fill.' },
  wrap(async () => (await pairs()).map((p) => ({ symbol: p.symbol, id: p.id, base: p.base, quote: p.quote, minFill: fromUnits(p.minFillBase, p.base.decimals) }))));

server.registerTool('mid', { title: 'Oracle mid', description: 'The reference mid the settlement contract will use for a pair right now (Pragma oracle, read on chain). Every fill in the next batch prints at this price.',
  inputSchema: { pair: z.string().describe('e.g. STRK/USDC') } },
  wrap(async ({ pair: sym }) => {
    const pair = await findPair(sym);
    const mid = await readU256(SETTLEMENT, 'reference_mid_x128', [pair.id]);
    return { pair: pair.symbol, mid: pricePretty(mid, pair), unit: `${pair.quote.symbol} per ${pair.base.symbol}`, midX128: mid.toString(), at: new Date().toISOString() };
  }));

server.registerTool('batches', { title: 'Settled batches', description: 'The last settled batches: pair, number of fills, time, settlement tx. Counts and hashes only, never sizes.',
  inputSchema: { limit: z.number().int().min(1).max(50).default(10) } },
  wrap(async ({ limit = 10 }) => {
    const all = await api('/v1/batches'), ps = await pairs();
    return all.slice(-limit).reverse().map((b) => ({ batchId: b.batchId, pair: ps.find((p) => p.id === b.pair)?.symbol ?? b.pair, fills: b.fills, at: new Date(b.ts < 1e12 ? b.ts * 1000 : b.ts).toISOString(), tx: b.txHash, voyager: b.txHash ? VOYAGER + b.txHash : null }));
  }));

server.registerTool('balances', { title: 'Balances', description: 'Balances of the configured account in every token the pool trades, and its allowance to the settlement contract.' },
  wrap(async () => {
    const acc = needAccount();
    const seen = new Map();
    for (const p of await pairs()) for (const t of [p.base, p.quote]) seen.set(t.symbol, t);
    const out = {};
    for (const t of seen.values()) {
      const [bal, al] = await Promise.all([readU256(t.address, 'balanceOf', [acc.address]), readU256(t.address, 'allowance', [acc.address, SETTLEMENT])]);
      out[t.symbol] = { balance: fromUnits(bal, t.decimals), allowance: fromUnits(al, t.decimals) };
    }
    return { account: acc.address, ...out };
  }));

const orderShape = {
  pair: z.string().describe('e.g. STRK/USDC'),
  side: z.enum(['buy', 'sell']).describe('buy = receive base, pay quote; sell = give base, receive quote'),
  size: z.string().describe('size in base token, human units, e.g. "20"'),
  limit_price: z.string().optional().describe('worst price you accept, quote per base. Default: the mid ± slippage_bps'),
  slippage_bps: z.number().int().min(0).max(10000).default(50).describe('band around the mid used when limit_price is omitted; 50 = 0.5 %'),
  expiry_minutes: z.number().min(1).max(1440).default(30),
};

server.registerTool('prepare_order', { title: 'Prepare an order (no signing, nothing sent)', description: 'Shows exactly what place_order would do: mid, worst price, size, what the account spends, whether balance and allowance cover it. Call it first and show the trader.', inputSchema: orderShape },
  wrap(async (a) => {
    const p = await prepare(a);
    const funds = account ? await allowance(p.spend.token, p.spend.amount) : null;
    return {
      pair: p.pair.symbol, side: a.side, size: `${fromUnits(p.sizeU, p.pair.base.decimals)} ${p.pair.base.symbol}`,
      mid: `${pricePretty(p.mid, p.pair)} ${p.pair.quote.symbol}`, worst_price: `${pricePretty(p.limit, p.pair)} ${p.pair.quote.symbol}`,
      you_spend_up_to: `${fromUnits(p.spend.amount, p.spend.token.decimals)} ${p.spend.token.symbol}`,
      expires: new Date(p.expiry * 1000).toISOString(),
      account: account ? account.address : 'read-only (set STARKNET_ACCOUNT to trade)',
      balance_ok: funds?.funded ?? null, allowance_ok: funds?.enough ?? null,
      next_step: !account ? 'configure an account' : !funds.funded ? `fund the account with ${p.spend.token.symbol}` : !funds.enough ? `approve_allowance for ${p.spend.token.symbol}` : 'place_order with the same arguments',
    };
  }));

server.registerTool('approve_allowance', { title: 'Approve the settlement contract', description: 'One on-chain tx: lets NoirSettlement pull up to `amount` of a token from the account with transfer_from. Needed once per token before the first order that spends it.',
  inputSchema: { token: z.string().describe('STRK, ETH, WBTC, USDC or USDT'), amount: z.string().describe('human units, e.g. "50"') } },
  wrap(async ({ token: sym, amount }) => {
    const acc = needAccount();
    const t = (await pairs()).flatMap((p) => [p.base, p.quote]).find((x) => x.symbol.toUpperCase() === sym.toUpperCase());
    if (!t) throw new Error(`unknown token ${sym}`);
    const amt = toUnits(amount, t.decimals);
    const tx = await acc.execute({ contractAddress: t.address, entrypoint: 'approve', calldata: [SETTLEMENT, ...u256(amt)] });
    await provider.waitForTransaction(tx.transaction_hash);
    return { approved: `${amount} ${t.symbol}`, spender: SETTLEMENT, tx: tx.transaction_hash, voyager: VOYAGER + tx.transaction_hash };
  }));

server.registerTool('place_order', { title: 'Place a sealed order', description: 'Signs the intent (SNIP-12) with the configured account, checks the hash and signature against the contract, seals it to the matcher key and submits it. Returns the order id and the view_key: keep both, they are the only way to read or cancel the order. Nothing about the order is public until it is crossed.', inputSchema: orderShape },
  wrap(async (a) => {
    const acc = needAccount();
    const p = await prepare(a);
    const funds = await allowance(p.spend.token, p.spend.amount);
    if (!funds.funded) throw new Error(`insufficient ${p.spend.token.symbol}: balance ${fromUnits(funds.balance, p.spend.token.decimals)}, order needs up to ${fromUnits(p.spend.amount, p.spend.token.decimals)}`);
    if (!funds.enough) throw new Error(`allowance too low for ${p.spend.token.symbol}: ${fromUnits(funds.current, p.spend.token.decimals)} approved, ${fromUnits(p.spend.amount, p.spend.token.decimals)} needed. Call approve_allowance first.`);
    const td = intentTypedData(p.intent, CHAIN);
    const sig = await acc.signMessage(td);
    const signature = Array.isArray(sig) ? sig.map(hex) : [hex(sig.r), hex(sig.s)];
    const h = TD.getMessageHash(td, acc.address);
    const onchain = await readU256(SETTLEMENT, 'intent_hash', [p.intent.trader, p.intent.pair, String(p.intent.side), ...u256(p.intent.maxSize), ...u256(p.intent.limitPxX128), String(p.intent.expiry), p.intent.nonce]);
    if (onchain !== BigInt(h)) throw new Error('intent hash mismatch between SDK and contract; refusing to send');
    const ok = await call(acc.address, 'is_valid_signature', [h, String(signature.length), ...signature]);
    if (BigInt(ok[0]) !== 0x56414c4944n) throw new Error('the account rejected its own signature; refusing to send');
    const k = await api('/v1/pubkey');
    if (k.mode !== 'account' || k.chainId !== CHAIN || BigInt(k.helper) !== BigInt(SETTLEMENT)) throw new Error(`matcher is ${k.mode} on ${k.chain ?? k.chainId} settling to ${k.helper}; this server expects account mode on the RPC's chain (${CHAIN}) settling to ${SETTLEMENT}`);
    if (k.kid && !(await verifySealKey(k.receiptKey, k))) throw new Error('the seal key in /v1/pubkey is not signed by the matcher identity key; refusing to send');
    const viewKey = randomFelt();
    const envelope = await seal({ intent: p.intent, signature, viewKey }, k); // names the key id; the key rotates
    const r = await api('/v1/orders', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(envelope) });
    return {
      order_id: r.id, view_key: viewKey, intent_hash: h, next_batch_within_s: Math.round((r.nextBatchWithin ?? 0) / 1000), receipt: r.receipt ?? null,
      pair: p.pair.symbol, side: a.side, size: `${fromUnits(p.sizeU, p.pair.base.decimals)} ${p.pair.base.symbol}`,
      worst_price: `${pricePretty(p.limit, p.pair)} ${p.pair.quote.symbol}`, expires: new Date(p.expiry * 1000).toISOString(),
      sealed_to: short(k.publicKey), seal_key_id: k.kid ?? null, note: 'sealed: only the matcher can open it, with a key it drops after two rotations. Use order_status with the view_key.',
    };
  }));

server.registerTool('order_status', { title: 'Order status', description: 'Remaining size, cancellation flag and fills of one of your orders. Needs the view_key returned by place_order.',
  inputSchema: { order_id: z.string(), view_key: z.string() } },
  wrap(async ({ order_id, view_key }) => {
    const [st, ps, bs] = await Promise.all([api(`/v1/orders/${encodeURIComponent(order_id)}`, { headers: { 'x-view-key': view_key } }), pairs(), api('/v1/batches')]);
    const pair = ps.find((p) => p.id === st.pair) ?? ps[0];
    const fills = (st.fills ?? []).map((f) => { const b = bs.find((x) => x.batchId === f.batchId); return { batchId: f.batchId, size: `${fromUnits(f.size, pair.base.decimals)} ${pair.base.symbol}`, price: `${pricePretty(f.priceX128, pair)} ${pair.quote.symbol}`, tx: b?.txHash ?? null, voyager: b?.txHash ? VOYAGER + b.txHash : null }; });
    return { order_id: st.id, pair: pair.symbol, side: st.side === 0 ? 'buy' : 'sell', size: `${fromUnits(st.maxSize, pair.base.decimals)} ${pair.base.symbol}`, remaining: `${fromUnits(st.remaining, pair.base.decimals)} ${pair.base.symbol}`, cancelled: !!st.cancelled, fills, state: st.cancelled ? 'cancelled' : fills.length && BigInt(st.remaining) === 0n ? 'filled' : fills.length ? 'partially filled' : 'open, waiting for the next batch' };
  }));

server.registerTool('cancel_order', { title: 'Cancel an order', description: 'Tells the matcher to stop crossing the order (off-chain, immediate). To make the signed intent dead on chain as well, call cancel_intent on the settlement contract.',
  inputSchema: { order_id: z.string(), view_key: z.string() } },
  wrap(async ({ order_id, view_key }) => {
    const r = await api(`/v1/orders/${encodeURIComponent(order_id)}/cancel`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ viewKey: view_key }) });
    return { order_id, cancelled: true, receipt: r.receipt ?? null, note: 'receipt: Ed25519 by the matcher receiptKey over noirstark/cancel/v1|hash|cancelledAt|window; verify with sdk/receipt.js verifyCancelReceipt' };
  }));

await server.connect(new StdioServerTransport());
