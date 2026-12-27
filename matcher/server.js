// NoirStark matcher · node server.js
// env: PORT, BATCH_MS (default 60000), ROTATE_MS (default 600000), REFERENCE (avnu|ekubo|fixed),
//      SEAL_PRIVATE_JWK (identity secret), STARKNET_RPC, SETTLEMENT_ADDRESS, OPERATOR_ADDRESS, OPERATOR_PRIVATE_KEY
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { typedData as td, shortString } from 'starknet';
import { generateSealKeypair } from '../sdk/seal.js';
import { intentTypedData } from '../sdk/typedData.js';
import { commitmentOf } from '../sdk/sealed.js';
import { cross, applyFills } from './lib/auction.js';
import { referenceMid } from './lib/reference.js';
import { loadPairs } from './lib/pairs.js';
import { Book } from './lib/book.js';
import { settle } from './lib/settle.js';
import { newDraw } from './lib/draw.js';
import { rpcChainId, chainName, chainIdOf } from './lib/chain.js';
import { receiptKeyFrom, receiptPublicHex, signReceipt, signCancel, signClose } from './lib/receipt.js';
import { SealRing } from './lib/sealring.js';

const PORT = Number(process.env.PORT ?? 8787);
const BATCH_MS = Number(process.env.BATCH_MS ?? 60_000);
// Each cross is scheduled BATCH_MS after the previous one, plus or minus a draw of up to JITTER_MS.
// The draw comes from a seed committed before the window opens (GET /v1/draw serves the commitment),
// and the seed is revealed after the close. The wait itself is never served while the window is open.
const JITTER_MS = Math.min(Number(process.env.JITTER_MS ?? 15_000), Math.floor(BATCH_MS / 2));
const STARTED_AT = Date.now();
// 'strk20' (default): sealed intents funded through the privacy pool, no signatures.
// 'account': SNIP-12 signed intents settled by NoirSettlement.
const MODE = process.env.MODE ?? 'strk20';
const RATE_LIMIT = Number(process.env.RATE_LIMIT ?? 60); // POST /v1/orders per minute per IP
const hits = new Map();
function limited(ip) { const now = Date.now(); const h = (hits.get(ip) ?? []).filter((t) => now - t < 60_000); h.push(now); hits.set(ip, h); return h.length > RATE_LIMIT; }
const pairs = loadPairs();
const pairById = new Map(pairs.map((p) => [p.id, p]));
const book = new Book();
// The chain is whatever the node says. With STARKNET_RPC set, starknet_chainId is asked once at
// startup and must agree with the pairs file; otherwise the process refuses to start.
const declaredChain = chainIdOf(pairs[0]?.network);
let chainId = declaredChain;
if (process.env.STARKNET_RPC) {
  chainId = await rpcChainId(process.env.STARKNET_RPC);
  if (chainId !== declaredChain) { console.error(`[noir] pairs are for ${chainName(declaredChain)} but the RPC is ${chainName(chainId)}: refusing to start`); process.exit(1); }
}
console.log(`[noir] chain ${chainName(chainId)} (${chainId})${process.env.STARKNET_RPC ? ', confirmed by the RPC' : ', from the pairs file (no STARKNET_RPC)'}`);

// SEAL_PRIVATE_JWK is the identity secret. It seals nothing: it derives the Ed25519 key that signs
// window receipts and each ephemeral seal key. The key traders seal to lives only in memory,
// rotates every ROTATE_MS and is dropped one period later (lib/sealring.js).
let identitySecret;
if (process.env.SEAL_PRIVATE_JWK) identitySecret = JSON.parse(process.env.SEAL_PRIVATE_JWK);
else { identitySecret = (await generateSealKeypair()).privateJwk; console.warn('[noir] ephemeral identity key (set SEAL_PRIVATE_JWK for a stable one)'); }
const receiptKey = receiptKeyFrom(identitySecret); const receiptPub = receiptPublicHex(receiptKey);
const ROTATE_MS = Number(process.env.ROTATE_MS ?? 600_000);
const ring = new SealRing({ identity: receiptKey, rotateMs: ROTATE_MS }); await ring.rotate(); ring.start();

const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type, x-view-key', 'access-control-allow-methods': 'GET,POST,OPTIONS' }); res.end(JSON.stringify(body, (_, v) => (typeof v === 'bigint' ? v.toString() : v))); };
const readBody = (req) => new Promise((ok, ko) => { let s = ''; req.on('data', (c) => { s += c; if (s.length > 64_000) ko(new Error('too large')); }); req.on('end', () => { try { ok(s ? JSON.parse(s) : {}); } catch (e) { ko(e); } }); });

/** Verify a sealed order. The chain re-verifies everything that matters; this only rejects malformed input. */
function validate(payload) {
  const { intent, signature, viewKey } = payload ?? {};
  if (!intent || !viewKey) throw new Error('bad payload');
  const pair = pairById.get(intent.pair);
  if (!pair) throw new Error('unknown pair');
  if (![0, 1].includes(Number(intent.side))) throw new Error('bad side');
  if (BigInt(intent.maxSize) <= 0n || BigInt(intent.limitPxX128) <= 0n) throw new Error('bad size/price');
  if (Number(intent.expiry) <= Math.floor(Date.now() / 1000)) throw new Error('expired');
  if (MODE === 'strk20') {
    if (!intent.key) throw new Error('missing key');
    return { intent, signature: [], viewKey, hash: commitmentOf(intent), pair };
  }
  if (!Array.isArray(signature) || signature.length < 1 || !intent.trader) throw new Error('missing signature');
  const hash = td.getMessageHash(intentTypedData(intent, chainId), intent.trader);
  return { intent, signature, viewKey, hash, pair };
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (req.method === 'OPTIONS') return json(res, 204, {});
    // health carries no resting-intent count: whether anyone is in the pool is not served
    if (url.pathname === '/v1/health') return json(res, 200, { ok: true, chain: chainName(chainId), batchMs: BATCH_MS, jitterMs: JITTER_MS, rotateMs: ROTATE_MS, batches: book.batches.length, up: Math.floor((Date.now() - STARTED_AT) / 1000) });
    // the seal key is ephemeral: kid, notAfter and an identity signature (receiptKey) come with it
    if (url.pathname === '/v1/pubkey') return json(res, 200, { ...ring.advertise(), chainId, chain: chainName(chainId), domain: 'NoirStark', mode: MODE, helper: process.env.SETTLEMENT_ADDRESS ?? null, receiptKey: receiptPub });
    if (url.pathname === '/v1/pairs') return json(res, 200, pairs.map((p) => ({ id: p.id, symbol: p.symbol, base: p.base, quote: p.quote, minFillBase: p.minFillBase })));
    if (url.pathname === '/v1/batches') return json(res, 200, book.batches.slice(-50)); // counts only, never sizes
    // the open window's commitment and the last revealed draws: seed, wait, opened and closed times
    if (url.pathname === '/v1/draw') return json(res, 200, { commit: draw.commit, openedAt: draw.openedAt, batchMs: BATCH_MS, jitterMs: JITTER_MS, revealed: draws.slice(-50) });
    if (url.pathname === '/v1/orders' && req.method === 'POST') {
      if (limited(req.socket.remoteAddress ?? 'x')) return json(res, 429, { error: 'rate limited' });
      const env = await readBody(req);
      const payload = await ring.open(env);
      const v = validate(payload);
      if (book.byHash.has(v.hash)) return json(res, 409, { error: 'duplicate' }); // same intent already resting
      const order = book.add({ id: randomUUID(), receivedAt: Date.now(), pair: v.pair.id, intent: v.intent, signature: v.signature, viewKey: v.viewKey, hash: v.hash, remaining: BigInt(v.intent.maxSize), fills: [], window: draw.commit });
      // signed statement: this hash was received at this time while this window's commitment was open
      const receipt = signReceipt(receiptKey, { hash: v.hash, receivedAt: order.receivedAt, window: draw.commit });
      return json(res, 201, { id: order.id, hash: v.hash, nextBatchWithin: BATCH_MS + JITTER_MS, receipt });
    }
    const m = url.pathname.match(/^\/v1\/orders\/([0-9a-f-]+)(\/cancel)?$/);
    if (m && req.method === 'GET') {
      // the view key travels in a header, never in the URL: request lines are what proxies and edges log
      if (url.searchParams.has('view')) return json(res, 400, { error: 'send the view key in the X-View-Key header, not in the URL' });
      const s = book.status(m[1], req.headers['x-view-key']); return s ? json(res, 200, s) : json(res, 404, { error: 'not found' });
    }
    if (m && m[2] && req.method === 'POST') {
      const b = await readBody(req); const o = book.cancel(m[1], b.viewKey);
      if (!o) return json(res, 404, { error: 'not found' });
      // signed statement: this hash stopped crossing at this time, while this window's commitment was open
      const receipt = signCancel(receiptKey, { hash: o.hash, cancelledAt: Date.now(), window: draw.commit });
      return json(res, 200, { cancelled: true, receipt });
    }
    return json(res, 404, { error: 'not found' });
  } catch (e) { return json(res, 400, { error: String(e.message ?? e) }); }
});

async function runBatch() {
  const now = Math.floor(Date.now() / 1000);
  book.sweep(now);
  for (const pair of pairs) {
    const orders = book.live(now).filter((o) => o.pair === pair.id);
    if (orders.length < 2) continue;
    let mid;
    try { mid = await referenceMid(pair); } catch (e) { console.warn(`[noir] ${pair.symbol} reference failed: ${e.message}`); continue; }
    const minFill = BigInt(Math.round(Number(pair.minFillBase) * 10 ** pair.base.decimals));
    const r = cross(orders, mid, now, { minFill });
    if (r.fills.length === 0) continue;
    const batchId = '0x' + Date.now().toString(16) + pair.id.slice(2, 10);
    try {
      const out = await settle({ batchId, fills: r.fills, mode: MODE });
      applyFills(book, r.fills);
      for (const f of r.fills) { book.get(f.buyId)?.fills.push({ batchId, size: f.size.toString(), priceX128: f.priceX128.toString() }); book.get(f.sellId)?.fills.push({ batchId, size: f.size.toString(), priceX128: f.priceX128.toString() }); }
      book.batches.push({ batchId, pair: pair.symbol, fills: r.fills.length, ts: now, mode: out.mode, txHash: out.txHash ?? null });
      console.log(`[noir] ${pair.symbol} batch ${batchId}: ${r.fills.length} fills (${out.mode})`);
    } catch (e) { console.error(`[noir] settle failed ${batchId}: ${e.message}`); }
  }
}

let draw; const draws = [];
function scheduleBatch() {
  draw = { ...newDraw(BATCH_MS, JITTER_MS), openedAt: Date.now() };
  setTimeout(async () => {
    const closed = draw; closed.closedAt = Date.now(); const before = book.batches.length;
    try { await runBatch(); } catch (e) { console.error(`[noir] batch failed: ${e.message}`); }
    const txs = book.batches.slice(before).map((b) => b.txHash ?? b.batchId).join(',') || '-';
    draws.push(signClose(receiptKey, { commit: closed.commit, seed: closed.seed, waitMs: closed.waitMs, openedAt: closed.openedAt, closedAt: closed.closedAt, txs }));
    if (draws.length > 50) draws.shift();
    scheduleBatch();
  }, draw.waitMs).unref();
}
scheduleBatch();
server.listen(PORT, () => console.log(`[noir] matcher on :${PORT} · batch ${BATCH_MS}ms ± ${JITTER_MS}ms · ${pairs.map((p) => p.symbol).join(', ')}`));
