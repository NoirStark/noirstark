# NoirStark protocol · v0

NoirStark is a midpoint dark pool on Starknet. It hides orders before they trade, crosses them at an external reference price, and settles them inside STRK20 shielded balances with every condition re-verified on chain.

## 1. Actors

| Actor | Sees | Can | Cannot |
|---|---|---|---|
| Trader | own intents, own fills (view key) | sign intents, cancel on chain | see the book |
| Matcher (operator) | all opened intents, in RAM | propose fills, refuse to cross | move funds, set a price outside the oracle band, settle an unsigned or overfilled intent |
| NoirSettlement (Cairo) | fills in calldata | verify and execute legs inside STRK20 | be bypassed: the shielded tokens only accept it as spender |
| Ekubo oracle | — | provides the TWAP the chain reads | — |

## 2. Intent

```
Intent {
  trader: ContractAddress     // the account that signs
  pair: felt252               // poseidon('NoirStark.pair', base, quote)
  side: u8                    // 0 buy base, 1 sell base
  max_size: u256              // base units
  limit_px_x128: u256         // worst price, quote per base, Q128.128
  expiry: u64                 // unix seconds
  nonce: felt252              // random
}
```

Signed as SNIP-12 revision 1 typed data, domain `NoirStark / 1 / <chainId> / 1`. The Cairo hash and the starknet.js hash are pinned equal in `contracts/tests/test_hashing.cairo` and `sdk/typedData.js`. Any SRC-6 account can sign: Argent, Braavos, multisigs, session keys, Falcon-512 post-quantum accounts.

## 3. Sealing

`sdk/seal.js`: ephemeral X25519 → HKDF-SHA256 (salt = ephemeral pubkey, info `noirstark/seal/v1`) → AES-256-GCM. Payload: `{intent, signature, viewKey}`, padded with spaces to a 1,024-byte bucket so every envelope has the same length. The matcher publishes its public key at `GET /v1/pubkey`; that key is ephemeral, rotates every 10 minutes, is signed by the matcher's Ed25519 identity key (`receiptKey`) and is dropped one period after it retires, so a seal key that leaks later opens nothing (`sdk/sealkey.js` verifies it). The view key is a random 128-bit secret the trader keeps; it gates `GET /v1/orders/:id` and cancellation at the matcher. On-chain cancellation needs no key: `cancel_intent(intent)` from the trader's account.

## 4. Batch auction

Every `BATCH_MS` (60 s mainnet default) plus a random draw of up to `JITTER_MS` (15 s) since the previous cross, per pair. The draw is never published:

1. `mid` = reference provider (`ekubo`: `get_price_x128_over_last(base, quote, period)` on the Ekubo oracle extension via `starknet_call`; `avnu`: midpoint of a two-way aggregator quote; `fixed`: tests).
2. Eligible: not expired, remaining > 0, buy limit ≥ mid, sell limit ≤ mid.
3. Matched = min(Σ buy remaining, Σ sell remaining). The lighter side is filled in full; the heavier side pro-rata on remaining size, floor, remainder to earliest arrivals one unit at a time (`allocate` is exact).
4. Allocations are zipped into pairwise fills (buyer, seller, size, price = mid). Self-crosses are skipped. Fills below the pair's `minFillBase` are dropped.
5. `settle_batch(batch_id, fills)` is sent from the operator account (or written to `matcher/data/` in dry-run).

There is no price discovery inside the pool. Nothing the matcher does changes the price; it can only choose not to cross.

## 5. Settlement, STRK20-native (`NoirAnonymizer`)

STRK20 contracts that touch shielded funds are *anonymizers*: the privacy pool withdraws tokens to the helper, calls its `privacy_invoke` entry point, and credits whatever `OpenNoteDeposit`s it returns into open notes whose owner stays hidden. NoirStark's helper (`contracts/src/anonymizer.cairo`) uses that in four moves:

| move | who | on chain |
|---|---|---|
| **Deposit** (`op 0`) | trader, through the STRK20 wallet API | pool → helper transfer of the input token, a `commitment`, an amount. No address, no fields. |
| **settle_batch** | operator | matched intents revealed (pair, side, size, limit, expiry, key); every condition re-verified; escrow moves into claimable balances keyed by commitment. |
| **Claim** (`op 1`) | trader, through the pool | proves knowledge of the secret behind `key`; helper approves the pool and returns the fills into two fresh notes. |
| **Refund** (`op 2`) | trader, after expiry | same, plus the unspent escrow. Needs the full intent because the chain may never have seen it. |

```
SealedIntent { pair, side, max_size, limit_px_x128, expiry, key }
key        = poseidon('NoirStark.key', secret)
commitment = poseidon('NoirStark.intent.v1', pair, side, max_size, limit_px_x128, expiry, key)
```

The trader signs nothing with an account: the escrow is the authorization, and the pool's proof is what put it there. Identities never touch the chain, not even at settlement. What v0 still reveals at settlement is size and limit of the matched intents; v1 proves them instead.

Checks in `settle_batch`, per fill: sides, same pair, pair enabled, both expiries, both limits, oracle band (contract reads Ekubo itself), distinct commitments, not closed, `filled + size ≤ max_size`, and escrow covers each side's input (`quote_amount` for the buyer, `size` for the seller). Fees (cap 30 bps) accrue on the quote leg and are swept by the owner.

Wallet-API shape (`sdk/sealed.js`): a claim is two `OPEN` transfers followed by the invoke whose calldata references `${openNoteIds[0]}` and `${openNoteIds[1]}`.

STRK20 pool addresses: mainnet `0x040337b1af3c663e86e333bab5a4b28da8d4652a15a69beee2b677776ffe812a`, Sepolia `0x0254a6b2997ef52e9f830ce1f543f6b29768295e8d17e2267d672c552cfe0d91`. Note: at the time of writing, shielding into the shared pool requires a screener attestation and is paused for new helpers until access lands; unshield and balance queries work.

## 5b. Settlement, public-account path (`NoirSettlement`)

`contracts/src/settlement.cairo` · `NoirSettlement`

For each fill, in order, reverting the whole batch on the first failure:

1. shape: size > 0, price > 0, buy is side 0, sell is side 1, same pair, pair enabled, buyer ≠ seller
2. time: both expiries > block timestamp
3. price: `sell.limit ≤ price ≤ buy.limit`, and `|price − oracle_mid| ≤ max_deviation_bps` (cap 500, default 50) with the oracle read **by the contract**
4. identity: SNIP-12 hashes, not cancelled, `filled + size ≤ max_size` for both, `is_valid_signature` on both account contracts returns `'VALID'`
5. legs: `base.shielded_transfer_from(seller, buyer, size)`, `quote.shielded_transfer_from(buyer, seller, quote − fee)`, optional fee (cap 30 bps) to treasury. `quote = size · price >> 128`, rounded down.

Events: `BatchSettled{batch_id, fills, timestamp}`, `FillSettled{batch_id, pair, buy_hash, sell_hash, size, price_x128}`. A trader recognises their own fill by hash; no address is emitted.

Storage: `filled[intent_hash]`, `cancelled[intent_hash]`, `batch_seen[batch_id]` (replay guard), pairs, risk params. Owner sets pairs, operator, risk, treasury. The operator has no other power.

### STRK20 adapter

The contract calls `IShieldedToken { shielded_transfer_from, shielded_balance_of, shielded_approve }`. Traders approve `NoirSettlement` as a shielded spender once per token. Binding to the production STRK20 ABI is confined to `contracts/src/interfaces.cairo`; the mocks in `contracts/src/mocks.cairo` implement the same trait for devnet runs.

## 6. Privacy model

| Fact | Pre-trade | Settlement v0 | v1 |
|---|---|---|---|
| order exists | hidden | hidden until filled | hidden |
| side, size, limit | hidden (sealed) | size in calldata; limit never revealed | hidden (proved) |
| who traded | hidden | never on chain (anonymizer path); hashes only in events | never on chain |
| price | — | = Ekubo mid, public by design | = Ekubo mid |
| validity (sigs, limits, band, overfill) | — | proved on chain | proved |

v0 trust: the operator sees opened intents in RAM and can censor. It cannot steal, misprice, or fabricate fills. v1 replaces plaintext calldata with an S-two client-side proof of a valid fill (sizes leave calldata); v2 adds threshold decryption so no single operator sees the book, and settlement on Starknet L1.

## 7. Risk parameters (defaults)

| param | default | cap |
|---|---|---|
| max_deviation_bps | 50 | 500 |
| oracle_period (s) | 60 | — |
| fee_bps | 0 (mainnet: 10 since 16 Dec 2026) | 30 |
| batch period | 60 s | — |

## 8. Verified on chain (devnet)

`deploy/e2e-devnet.log` records a full round trip on starknet-devnet 0.12 (RPC 0.10): two deposits through the mock STRK20 pool under commitments, two sealed intents, one `settle_batch` sent by the matcher as operator, two claims returning fills into fresh notes (1000 STRK to the buyer, 65.999999 USDC to the seller at a 0.066 mid). `node deploy/deploy.mjs devnet` and `node deploy/e2e.mjs` reproduce it.


## Deployed · Starknet Mainnet

| contract | address |
|---|---|
| NoirSettlement (public settlement, STRK/USDC) | [`0x2f670c7bbd1ddee48691c6c2abb6ddcaeafc78304468d4105160440dbdfafe`](https://voyager.online/contract/0x2f670c7bbd1ddee48691c6c2abb6ddcaeafc78304468d4105160440dbdfafe) |
| PragmaOracle adapter (reference mid: Pragma STRK/USD ÷ USDC/USD medians, max age 1 h, ≥ 3 sources) | [`0x78b51cbdc4ab7503e020a9de69d8c9146b3c07b5591df44037cdf896bb9aa0f`](https://voyager.online/contract/0x78b51cbdc4ab7503e020a9de69d8c9146b3c07b5591df44037cdf896bb9aa0f) |
| STRK | [`0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d`](https://voyager.online/contract/0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d) |
| USDC | [`0x053c91253bc9682c04929ca02ed00b3e423f6710d2ee7e0d5ebb06f3ecf368a8`](https://voyager.online/contract/0x053c91253bc9682c04929ca02ed00b3e423f6710d2ee7e0d5ebb06f3ecf368a8) |

Class hashes: NoirSettlement `0x1a959db3b44a78104e2904b2a98ef36a0d37bc0df419aa43336250df455587b`, PragmaOracle `0x1445798678f20c68c13cd8fc7189a4661e3b3a75aae1673d53d6a607f0c7526` · pair id `0x5a530b3e7a7c9693ff7a7b8762c5592c2b6def7c79fa149db2c689a7378d77e` · operator `0x130d667a8b127e60e361e29ff102b3d85cadd316567897b83f62e33a3e8ba2d` (dedicated account, can only call `settle_batch`). Why Pragma: on 2026-12-07 Ekubo's USDC-quoted oracle pools were stale (STRK at 0.095 and ETH at 2,580 vs 0.053 and 1,456 on the market), so the Ekubo oracle extension is kept for pairs with live oracle pools and Pragma backs STRK/USDC. Mainnet v0 settles publicly: traders approve NoirSettlement as an ERC-20 spender and sign SNIP-12 intents; pre-trade privacy (sealed orders, midpoint cross) is live, shielded STRK20 settlement runs on Sepolia until pool access lands.

Matcher (24/7): `https://matcher-production-5790583a.up.railway.app` · mode `account` · reference: the same PragmaOracle the contract reads.
Pairs live on mainnet (all read through the Pragma adapter):

| pair | pair id |
|---|---|
| STRK/ETH | `0xe3c975ad9b987c98d163846af6191890b096df17152b621d66231a940efb11` |
| STRK/WBTC | `0x190180ceb263ccc647555d702785f327a4b6db2bdc4ed02321621fdce759bc4` |
| STRK/USDC | `0x5a530b3e7a7c9693ff7a7b8762c5592c2b6def7c79fa149db2c689a7378d77e` |
| ETH/USDC | `0x363fed9bfc2aa259346ff4b21403dd6812f07e89d18b9226b1eba4ed0796b95` |
| WBTC/USDC | `0x764ba45e33420d09ee0ea3617da3a56aaf735e7e920aecf4fc4577ac176d82a` |
| STRK/USDT | `0x54cee6ba13489680aa8b5e438992e2b4a24f1e0c7b6b2794126a32570e76d12` |
| ETH/USDT | `0x31f4a8d47bd721efdd479d5e3319030e3c033b5241a87abb535d03be7643f37` |
| WBTC/USDT | `0x7786f3b9144a9260305195dad97ed62056589ae4550166d061a599fa74ed959` |

Feeds and pairs txs: [`0x6e362a58…`](https://voyager.online/tx/0x6e362a58febfada847ede66f7b5f5f2da83903a9a770ae11cc38318c959f7a7), [`0x7be7f22d…`](https://voyager.online/tx/0x7be7f22d4501d4602fab0d3001175a917ad001aef375d485832b76ed19f0adf), [`0x2350ecc7…`](https://voyager.online/tx/0x2350ecc700de77b70ca8471b149dd93ac3bde25dfc7baef7a4f5e010e06457e) (USDT feed and the three USDT pairs, 27 Dec 2026).


## Deployed · Starknet Sepolia

| contract | address |
|---|---|
| NoirAnonymizer (STRK20 path) | [`0x58e30b05231d1b5e0dd05508076f3e491986014798c8069ded8f6a1dad99838`](https://sepolia.voyager.online/contract/0x58e30b05231d1b5e0dd05508076f3e491986014798c8069ded8f6a1dad99838) |
| NoirSettlement (account path) | [`0x4ffdc9b9914deb3136c614b09a0e1ba7b4c9ec9eb334f011eee59473c6261cf`](https://sepolia.voyager.online/contract/0x4ffdc9b9914deb3136c614b09a0e1ba7b4c9ec9eb334f011eee59473c6261cf) |
| Mock STRK20 pool | [`0x5ece3421b58f8126baa3590edc48d1082aee2888b407a316ce49e9d3eac15e8`](https://sepolia.voyager.online/contract/0x5ece3421b58f8126baa3590edc48d1082aee2888b407a316ce49e9d3eac15e8) |
| STRK mock (base) | [`0x282850cf75d5675cab93e170fce2b820750825fc348697221bd38087b3e6b35`](https://sepolia.voyager.online/contract/0x282850cf75d5675cab93e170fce2b820750825fc348697221bd38087b3e6b35) |
| USDC mock (quote) | [`0x4c68204962ddf989debb0a086081d7c5fcb6a77c976a061105d13b456b36262`](https://sepolia.voyager.online/contract/0x4c68204962ddf989debb0a086081d7c5fcb6a77c976a061105d13b456b36262) |
| Oracle mock (0.066) | [`0xc6a7dc1d4d4622b8562d08098acf2ca8c5e634e82a78e51d93322f3a978fb0`](https://sepolia.voyager.online/contract/0xc6a7dc1d4d4622b8562d08098acf2ca8c5e634e82a78e51d93322f3a978fb0) |

Verified on Sepolia too: `deploy/e2e-sepolia.log` records the same round trip on the public testnet, settled by [`settle_batch` tx 0xf1ea920d…](https://sepolia.voyager.online/tx/0xf1ea920daf59f0f8396d29e95492ec9e39602287329223bd9afed7525ac361).

Pair id `0x14005a35263462e23806857c3813c477248faa22a4cbe4a7e8cc3e7e39e53b9` · deployer/operator `0x395b3769e13ffbbd1332ee2214ada65242ac620200bd6a0d8a10c07451230bd` · RPC `https://starknet-sepolia.drpc.org` (publicnode and Blast cannot compile Sierra 1.10 for fee estimation).

## 8b. Deploying

```bash
# build + test
cd contracts && scarb build && scarb test

# declare + deploy with sncast (starknet-foundry), Sepolia first
sncast --account noir-owner declare --contract-name NoirSettlement --network sepolia
sncast --account noir-owner deploy --class-hash <hash> --network sepolia \
  --constructor-calldata <owner> <operator> <ekubo_oracle> <treasury> 50 60 0
sncast --account noir-owner invoke --contract-address <settlement> --function register_pair \
  --calldata <STRK> <USDC> --network sepolia

# matcher
cd matcher && npm i && npm run keygen > .env   # SEAL_PUBLIC_KEY / SEAL_PRIVATE_JWK
SETTLEMENT_ADDRESS=<settlement> OPERATOR_ADDRESS=<operator> OPERATOR_PRIVATE_KEY=<key> \
STARKNET_RPC=<rpc> REFERENCE=ekubo node server.js
```

Without operator credentials the matcher runs dry and writes each batch's calldata to `matcher/data/`.

## 9. Threat model, briefly

- **Front-running**: nothing to see pre-trade; price is external; fills carry no information except that they happened.
- **Operator misprice**: impossible; the contract reads the oracle and enforces the band.
- **Operator fabricates a fill**: impossible; both signatures are checked by the accounts themselves.
- **Operator overfills / replays**: impossible; `filled` and `batch_seen` are on chain.
- **Operator censors**: possible in v0. Mitigation: multiple operators (v2 threshold), and intents expire so nothing is stuck.
- **Oracle manipulation**: bounded by the TWAP period and the band; a manipulated mid also hurts the manipulator since every fill crosses at it.
- **Size leak in calldata (v0)**: documented; removed in v1.
