# Matcher API · v1

The terminal at noirstark.com is one client. Anything that can do X25519, AES-GCM and a SNIP-12 signature can be another. This page is the whole surface: seven endpoints, one envelope format, one typed message.

## 1. Base URL and mode

| Setting | Value |
|---|---|
| Base URL | `https://matcher-production-5790583a.up.railway.app` |
| Mode | `account` on mainnet: intents are signed by a Starknet account and settled with public ERC-20 transfers |
| Chain | `0x534e5f4d41494e` (SN_MAIN) |
| Batch period | 60 s ± 15 s. Each cross is scheduled after the previous one plus a random draw of up to `jitterMs`; the draw is never served, so nobody can time the last order into a batch |
| Rate limit | 60 `POST /v1/orders` per minute per IP |
| CORS | open, `*` |

Every response is JSON. Errors are `{ "error": "…" }` with a 4xx status. Machine-readable description: [openapi.json](https://www.noirstark.com/openapi.json) (OpenAPI 3.1).

## 2. Endpoints

| Method | Path | Returns |
|---|---|---|
| GET | `/v1/health` | `{ ok, batchMs, jitterMs, rotateMs, batches, up }` · rotateMs = seal-key rotation period · batches = settled since the process started, up = seconds. It never says how many intents are resting, nor when the next cross closes |
| GET | `/v1/pubkey` | `{ publicKey, kid, notAfter, rotateMs, sig, chainId, chain, domain, mode, helper, receiptKey }` · `chainId` is what the matcher's RPC answered to `starknet_chainId` at startup (`chain` is its name); it is the chain in the SNIP-12 domain your account signs, so an intent signed for one Starknet network is not valid on another · publicKey is the X25519 key you seal to; it is ephemeral: `kid` names it, `notAfter` (ms) is when it retires, `sig` is Ed25519 by `receiptKey` over `noirstark/sealkey/v1\|publicKey\|kid\|notAfter`. helper is the settlement contract, receiptKey the identity key that signs window receipts and seal keys |
| GET | `/v1/pairs` | `[{ id, symbol, base, quote, minFillBase }]` · id is the pair felt used inside intents |
| GET | `/v1/batches` | last 50 settled batches: `[{ batchId, pair, fills, ts, mode, txHash }]` · counts and hashes only, never sizes |
| GET | `/v1/draw` | `{ commit, openedAt, batchMs, jitterMs, revealed[] }` · commit = sha256 of the seed behind the open window's close; revealed = last 50 closed windows with `seed, waitMs, openedAt, closedAt, txs, sig`. `sig` = Ed25519 by `receiptKey` over `noirstark/close/v1\|commit\|seed\|openedAt\|closedAt\|txs` (txs = settled tx hashes joined by `,`, or `-`): the matcher signs when each window closed and what it settled, so a window receipt's commit resolves to a close it cannot deny. Recompute `sha256(seed)` and `waitMs = batchMs + (sha256(seed‖"wait")[0..8] mod (2·jitterMs+1)) − jitterMs`, then compare `closedAt − openedAt` with it: the close was fixed before any order of that window arrived |
| POST | `/v1/orders` | body = sealed envelope · returns `{ id, hash, nextBatchWithin, receipt }` · nextBatchWithin = upper bound in ms, the actual second is drawn · receipt = `{ hash, receivedAt, window, sig }`, Ed25519 over `noirstark/receipt/v1\|hash\|receivedAt\|window`, window = the open window's commitment from `/v1/draw`. `409 duplicate` if the same intent hash is already resting |
| GET | `/v1/orders/:id` | header `X-View-Key: <viewKey>` · `{ id, pair, side, maxSize, remaining, cancelled, window, fills[] }` · needs the view key you sealed in. The key travels in a header, never in the URL: a `?view=` query is refused with 400 so it cannot end up in a request log |
| POST | `/v1/orders/:id/cancel` | body `{ viewKey }` · stops the matcher from crossing it · returns `{ cancelled: true, receipt }`, receipt = `{ hash, cancelledAt, window, sig }`, Ed25519 over `noirstark/cancel/v1\|hash\|cancelledAt\|window`: proof the matcher stopped the order while that window was still open. To make it dead on chain, call `cancel_intent` on the contract |

The matcher stores hashes, sizes and fills in RAM only. Intents are dropped one hour after they expire. A batch settled on chain is never written to disk; only a dry run (no operator key configured) keeps its call in `matcher/data/` for replay. The view key is read from a header, so it never appears in a request line.

## 3. The intent

What you sign, SNIP-12 revision 1, domain `NoirStark` version `1`:

| Field | Type | Meaning |
|---|---|---|
| trader | ContractAddress | the account that signs and whose tokens move |
| pair | felt | pair id from `/v1/pairs` |
| side | u128 | 0 = buy base, 1 = sell base |
| maxSize | u256 | base units, raw (18 decimals for STRK and ETH, 8 for WBTC) |
| limitPxX128 | u256 | worst price you accept, quote raw units per base raw unit, Q128.128 |
| expiry | timestamp | unix seconds, the contract refuses to settle after it |
| nonce | felt | any random felt, makes the hash unique |

The contract recomputes the same hash in Cairo (`intent_hash`) and verifies the signature through the account's `is_valid_signature`. The SDK pins both sides with a parity test.

## 4. The envelope

```
payload   = { intent, signature: [r, s], viewKey }
eph       = X25519 keypair, fresh per order
shared    = X25519(eph.private, matcher.publicKey)
key       = HKDF-SHA256(shared, salt = eph.public, info = "noirstark/seal/v1")
plain     = JSON(payload) padded with spaces to a multiple of 1024 bytes
envelope  = { v: 1, kid, epk: b64(eph.public), iv: b64(12 random bytes), ct: b64(AES-GCM(key, iv, plain)) }
```

Only the matcher can open it, and only for a while: `matcher.publicKey` rotates every `rotateMs` (10 minutes). The matcher holds the current key and the previous one, then drops the private half. An envelope sealed to a key two rotations old is refused with `400 stale seal key`. The long-lived secret in the matcher's environment seals nothing: it only derives `receiptKey`, which signs each seal key. Pin `receiptKey`, verify `sig` with `sdk/sealkey.js` (`verifySealKey(receiptKey, pubkey)`), seal to the whole `/v1/pubkey` object so the envelope carries `kid`, and fetch it right before sealing. Every envelope has the same length (1,040-byte ciphertext for any order that fits the bucket), so the wire does not learn the shape of the order. The `viewKey` is a random felt you keep: it is the only credential for reading or cancelling the order later.

## 5. Before you submit

The contract moves tokens with `transfer_from`, so the account must approve the settlement contract first, once per token: the quote token for buys, the base token for sells. Allowance must cover size × limit price. The terminal shows the exact amount; the contract address is in `/v1/pubkey` as `helper`.

## 6. Minimal client

```js
import { intentTypedData } from './sdk/typedData.js';
import { seal, randomFelt } from './sdk/seal.js';
import { verifySealKey } from './sdk/sealkey.js';

const M = 'https://matcher-production-5790583a.up.railway.app';
const pub = await (await fetch(`${M}/v1/pubkey`)).json(); // fetch right before sealing: the key rotates
const pair = (await (await fetch(`${M}/v1/pairs`)).json()).find((p) => p.symbol === 'STRK/USDC');

const intent = { trader: account.address, pair: pair.id, side: 0, maxSize: '20000000000000000000',
  limitPxX128: '…', expiry: Math.floor(Date.now() / 1000) + 1800, nonce: randomFelt() };
const sig = await account.signMessage(intentTypedData(intent, pub.chainId));
const viewKey = randomFelt();
if (!(await verifySealKey(pub.receiptKey, pub))) throw new Error('seal key not signed by the matcher');
const env = await seal({ intent, signature: [sig.r, sig.s], viewKey }, pub); // carries pub.kid

const { id } = await (await fetch(`${M}/v1/orders`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(env) })).json();
const status = await (await fetch(`${M}/v1/orders/${id}`, { headers: { 'x-view-key': viewKey } })).json();
```

`deploy/mainnet-cross.mjs` in the repository is a complete example: two accounts, a buy and a sell, allowances, submission and the wait for the batch.

## 7. What the matcher can and cannot do

It sees opened intents in RAM and can refuse to cross you. It cannot move funds, set a price outside the oracle band, overfill, replay a batch or settle an intent you did not sign. Every one of those is checked by the contract, not by the matcher. Read the [protocol](./) for the full list.

## 8. Agents: the MCP server

`mcp/` in the repository wraps this API as [Model Context Protocol](https://modelcontextprotocol.io) tools, so an AI agent in Claude Desktop, Claude Code, Cursor or your own loop can trade here without a front end: `health`, `pairs`, `mid`, `batches`, `balances`, `prepare_order`, `approve_allowance`, `place_order`, `order_status`, `cancel_order`. The agent's Starknet account signs inside the server process; the order is sealed there too, so the model never sees a cleartext order after it asks for it, and neither does anything on the wire. A per-order cap (`NOIRSTARK_MAX_SIZE`) is enforced before signing. Setup and the full tool table: [mcp/README.md](https://github.com/NoirStark/noirstark/tree/main/mcp).

## 9. Install the SDK

`npm i https://www.noirstark.com/sdk/noirstark-sdk-0.1.0.tgz` (sha256 `eadb7019683ae8601424f2ed5c0f090794fb315d4466db0861195e1a5321dbee`, tag `sdk-v0.1.0`), or in the browser `import … from 'https://esm.sh/gh/NoirStark/noirstark@f80d0d7/sdk/index.js'`. Details in [sdk/README.md](https://github.com/NoirStark/noirstark/tree/sdk-v0.1.0/sdk).
