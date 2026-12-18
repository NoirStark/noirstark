# @noirstark/sdk

Client pieces for [NoirStark](https://www.noirstark.com), the midpoint dark pool on Starknet. No framework, no bundler, plain ES modules. Runs in Node 20+ and in the browser (WebCrypto).

```
npm i @noirstark/sdk
```

| Module | What it does |
|---|---|
| `typedData` | `intentTypedData(intent, chainId)`: the SNIP-12 rev 1 message your account signs (7 fields, domain `NoirStark v1`). `priceToX128`, `x128ToPrice`, `SIDE`. |
| `seal` | `seal(payload, matcherPubB64)`: X25519 ECDH → HKDF-SHA256 → AES-256-GCM envelope the matcher opens. `open`, `generateSealKeypair`, `randomFelt`. |
| `calldata` | `encodeIntent`, `encodeFill`, `encodeSettleBatch`, `encodeCancelIntent`: the Cairo calldata layouts of `NoirSettlement`. |
| `sealed` | Helpers for the STRK20 shielded flow (Sepolia): commitments, deposit, claim and refund actions. |

## Place a sealed order

```js
import { Account, RpcProvider, typedData as TD } from 'starknet';
import { intentTypedData, priceToX128, seal, randomFelt, SIDE } from '@noirstark/sdk';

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

const { publicKey } = await (await fetch(`${MATCHER}/v1/pubkey`)).json();
const envelope = await seal({ intent, signature, viewKey }, publicKey);
const { id } = await (await fetch(`${MATCHER}/v1/orders`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(envelope) })).json();

const status = await (await fetch(`${MATCHER}/v1/orders/${id}?view=${viewKey}`)).json();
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
