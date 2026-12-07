// NoirStark · end-to-end on a real Starknet node (devnet), STRK20 path.
//   node deploy/e2e.mjs            (expects deployments/devnet.json and a running matcher on :8787
//                                   with MODE=strk20, SETTLEMENT_ADDRESS=<anonymizer>, OPERATOR_* set)
// Two traders: Alice buys 1000 STRK, Bob sells 1000 STRK, both at the mid.
//   1. each funds a sealed intent through the (mock) STRK20 pool under a commitment
//   2. each seals the intent to the matcher
//   3. the matcher crosses at the mid and settles on chain (settle_batch)
//   4. each claims their fill into a fresh note through the pool
import { readFileSync } from 'node:fs';
import { RpcProvider, Account, CallData } from 'starknet';
import { keyOf, commitmentOf, encodePrivacyInvoke, OP } from '../sdk/sealed.js';
import { seal, randomFelt } from '../sdk/seal.js';

const ROOT = new URL('..', import.meta.url).pathname;
const network = process.argv[2] ?? 'devnet';
const dep = JSON.parse(readFileSync(`${ROOT}deployments/${network}.json`, 'utf8'));
const MATCHER = process.env.MATCHER ?? 'http://localhost:8787';
if (!dep.trader) { // public networks: the deployer plays the trader (it drives the mock pool)
  const all = JSON.parse(readFileSync(`${process.env.HOME}/.starknet_accounts/starknet_open_zeppelin_accounts.json`, 'utf8'));
  const a = all['alpha-sepolia']['noir-owner']; dep.trader = { address: a.address, privateKey: a.private_key };
}
const E18 = 10n ** 18n, E6 = 10n ** 6n;
const provider = new RpcProvider({ nodeUrl: process.env.STARKNET_RPC ?? dep.nodeUrl });
const trader = new Account({ provider, address: dep.trader.address, signer: dep.trader.privateKey }); // drives the mock pool in tests
const { base, quote, pool, anonymizer } = dep.contracts;
const mid = BigInt(dep.pair.midX128);
const u256 = (v) => ({ low: BigInt(v) & ((1n << 128n) - 1n), high: BigInt(v) >> 128n });
const log = (...a) => console.log('[e2e]', ...a);

async function call(contract, entrypoint, calldata = []) {
  const r = await provider.callContract({ contractAddress: contract, entrypoint, calldata });
  return r.map((x) => BigInt(x));
}
async function poolInvoke(token, amount, calldata, noteOwner) {
  const tx = await trader.execute({ contractAddress: pool, entrypoint: 'invoke', calldata: CallData.compile({ helper: anonymizer, token, amount: u256(amount), calldata, note_owner: noteOwner }) });
  await provider.waitForTransaction(tx.transaction_hash);
  return tx.transaction_hash;
}

const pub = await (await fetch(`${MATCHER}/v1/pubkey`)).json();
if (pub.mode !== 'strk20') throw new Error('matcher must run with MODE=strk20');
log('matcher', MATCHER, 'helper', pub.helper);

const expiry = Math.floor(Date.now() / 1000) + 3600;
const mk = (side, secret) => ({ pair: dep.pair.id, side, maxSize: (1000n * E18).toString(), limitPxX128: (side === 0 ? mid + mid / 100n : mid - mid / 100n).toString(), expiry, key: keyOf(secret) });
const alice = { secret: randomFelt(), note: randomFelt() }, bob = { secret: randomFelt(), note: randomFelt() }; // note owner stand-ins, fresh per run
alice.intent = mk(0, alice.secret); bob.intent = mk(1, bob.secret);
alice.c = commitmentOf(alice.intent); bob.c = commitmentOf(bob.intent);

// 1. fund through the pool: Alice escrows 70 USDC (1000 STRK at 0.066 = 66), Bob escrows 1000 STRK
log('deposit alice', await poolInvoke(quote, 70n * E6, encodePrivacyInvoke({ op: OP.DEPOSIT, commitment: alice.c, token: quote, amount: 70n * E6 }), alice.note));
log('deposit bob  ', await poolInvoke(base, 1000n * E18, encodePrivacyInvoke({ op: OP.DEPOSIT, commitment: bob.c, token: base, amount: 1000n * E18 }), bob.note));
log('escrow alice (quote)', (await call(anonymizer, 'escrow_of', [alice.c, quote]))[0] / E6, 'USDC');

// 2. seal to the matcher
for (const [name, t] of [['alice', alice], ['bob', bob]]) {
  const env = await seal({ intent: t.intent, viewKey: randomFelt() }, pub.publicKey);
  const r = await (await fetch(`${MATCHER}/v1/orders`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(env) })).json();
  if (!r.id) throw new Error(`${name} rejected: ${JSON.stringify(r)}`);
  t.id = r.id; log(`sealed ${name}`, r.id, 'hash', r.hash);
}

// 3. wait for the matcher to cross and settle on chain
log('waiting for the batch…');
let filled = 0n;
for (let i = 0; i < 150 && filled === 0n; i++) { await new Promise((r) => setTimeout(r, 2000)); filled = (await call(anonymizer, 'filled_of', [alice.c]))[0]; }
if (filled === 0n) throw new Error('no fill after 180 s');
await new Promise((r) => setTimeout(r, 1500));
const batches = await (await fetch(`${MATCHER}/v1/batches`)).json();
log('filled alice', filled / E18, 'STRK · batch', batches.at(-1));
const u = (r, i) => r[i] + (r[i + 1] << 128n); // u256 comes back as (low, high)
const ra = await call(anonymizer, 'claimable_of', [alice.c]), rb = await call(anonymizer, 'claimable_of', [bob.c]);
const [ab, aq] = [u(ra, 0), u(ra, 2)], [bb, bq] = [u(rb, 0), u(rb, 2)];
log('claimable alice', ab / E18, 'STRK', aq / E6, 'USDC · bob', bb / E18, 'STRK', Number(bq) / 1e6, 'USDC');

// 4. claim into fresh notes
log('claim alice', await poolInvoke(base, 0n, encodePrivacyInvoke({ op: OP.CLAIM, commitment: alice.c, secret: alice.secret, noteBase: '0x1', noteQuote: '0x2' }), alice.note));
log('claim bob  ', await poolInvoke(base, 0n, encodePrivacyInvoke({ op: OP.CLAIM, commitment: bob.c, secret: bob.secret, noteBase: '0x3', noteQuote: '0x4' }), bob.note));
const na = (await call(pool, 'note_balance', [alice.note, base]))[0], nb = (await call(pool, 'note_balance', [bob.note, quote]))[0];
log('note alice', na / E18, 'STRK · note bob', Number(nb) / 1e6, 'USDC');
if (na !== 1000n * E18) throw new Error('alice note mismatch');
log('OK · full round trip settled on chain');
