# @noirstark/sdk

Client pieces for [NoirStark](https://www.noirstark.com), the midpoint dark pool on Starknet. No framework, no bundler, plain ES modules. Runs in Node 20+ and in the browser (WebCrypto).

No registry, no account. The package is a tarball on our domain, pinned by a git tag and a hash:

```
npm i https://www.noirstark.com/sdk/noirstark-sdk-0.1.0.tgz
```

sha256 `eadb7019683ae8601424f2ed5c0f090794fb315d4466db0861195e1a5321dbee` · tag [`sdk-v0.1.0`](https://github.com/NoirStark/noirstark/tree/sdk-v0.1.0/sdk). npm records the tarball's integrity in your lockfile, so a swapped file would fail to install.

In the browser, straight from the pinned source (commit `f80d0d7`, the one tag `sdk-v0.1.0` points at; bare imports resolved by esm.sh):

```js
import { intentTypedData, priceToX128, seal, randomFelt, SIDE } from 'https://esm.sh/gh/NoirStark/noirstark@f80d0d7/sdk/index.js';
```

Or copy the seven files: they are plain ES modules and only `sealed.js` imports anything (`starknet`).

| Module | What it does |
|---|---|
| `typedData` | `intentTypedData(intent, chainId)`: the SNIP-12 rev 1 message your account signs (7 fields, domain `NoirStark v1`). `priceToX128`, `x128ToPrice`, `SIDE`. |
| `seal` | `seal(payload, pubkey)`: X25519 ECDH → HKDF-SHA256 → AES-256-GCM envelope the matcher opens, padded to a 1,024-byte bucket. Pass the whole `/v1/pubkey` object so the envelope names the key id. `open`, `generateSealKeypair`, `randomFelt`. |
| `sealkey` | `verifySealKey(receiptKey, pubkey)`: the seal key rotates every 10 minutes; check it is signed by the matcher's identity key before sealing. `kidOf`. |
| `receipt` | `verifyReceipt`, `verifyCancelReceipt`, `verifyCloseReceipt(receiptKey, close)`: the matcher's three signed statements, window arrival, cancel and window close, checked with WebCrypto Ed25519. |
| `calldata` | `encodeIntent`, `encodeFill`, `encodeSettleBatch`, `encodeCancelIntent`: the Cairo calldata layouts of `NoirSettlement`. |
| `sealed` | Helpers for the STRK20 shielded flow (Sepolia): commitments, deposit, claim and refund actions. |

## Phones

Nothing here needs Node. The sealing uses WebCrypto (X25519, HKDF-SHA256, AES-256-GCM), available in Chrome 133+ and in every browser that tracks it: Chrome for Android, Samsung Internet, Android WebView, Firefox, Safari. Import the pinned URL above from a page or a WebView and the order is signed and sealed on the device. No app, no store.

## Place a sealed order

```js
import { Account, RpcProvider, typedData as TD } from 'starknet';
import { intentTypedData, priceToX128, seal, verifySealKey, randomFelt, SIDE } from '@noirstark/sdk';

const MATCHER = 'https://matcher-production-5790583a.up.railway.app';
const provider = new RpcProvider({ nodeUrl: 'https://starknet-rpc.publicnode.com' });
const account = new Account(provider, process.env.STARKNET_ACCOUNT, process.env.STARKNET_PRIVATE_KEY);

const pairs = await (await fetch(`${MATCHER}/v1/pairs`)).json();
const pair = pairs.find((p) => p.symbol === 'STRK/USDC');

const intent = {
  trader: account.address,
  pair: pair.id,
  side: SIDE.BUY,
  maxSize: 40n * 10n ** 18n,                 // 40 STRK, base units
  limitPxX128: priceToX128(0.0416, 18, 6),   // worst price, quote per base
  expiry: Math.floor(Date.now() / 1000) + 1800,
  nonce: randomFelt(),
};

const chainId = await provider.getChainId();
const signature = await account.signMessage(intentTypedData(intent, chainId));
const viewKey = randomFelt();              // keep it: status and cancel answer only to it

const pub = await (await fetch(`${MATCHER}/v1/pubkey`)).json(); // right before sealing: the key rotates
if (!(await verifySealKey(pub.receiptKey, pub))) throw new Error('seal key not signed by the matcher');
const envelope = await seal({ intent, signature, viewKey }, pub);
const { id } = await (await fetch(`${MATCHER}/v1/orders`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(envelope) })).json();

const status = await (await fetch(`${MATCHER}/v1/orders/${id}`, { headers: { 'x-view-key': viewKey } })).json(); // header, never the URL
```

Before the first order, approve the **settlement contract** (never the matcher) to spend the side you are selling: USDC for a buy, the base token for a sell. The contract pulls funds only inside a fill you signed. Everything the contract checks is listed in the [trust model](https://www.noirstark.com/docs/trust.html).

## Parity

`intentTypedData` produces the same hash as `intent_hash(intent)` on the contract. The test suite checks the typed-data hash, the envelope round trip and the calldata layouts:

```
npm test
```

## Links

[Protocol](https://www.noirstark.com/docs/) · [API](https://www.noirstark.com/docs/api.html) · [MCP server](https://github.com/NoirStark/noirstark/tree/main/mcp) · [Prints](https://www.noirstark.com/prints)

MIT.
