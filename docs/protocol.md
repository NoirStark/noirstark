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

`sdk/seal.js`: ephemeral X25519 → HKDF-SHA256 (salt = ephemeral pubkey, info `noirstark/seal/v1`) → AES-256-GCM. Payload: `{intent, signature, viewKey}`. The matcher publishes its public key at `GET /v1/pubkey`. The view key is a random 128-bit secret the trader keeps; it gates `GET /v1/orders/:id` and cancellation at the matcher. On-chain cancellation needs no key: `cancel_intent(intent)` from the trader's account.

## 4. Batch auction

Every `BATCH_MS` (60 s mainnet default) per pair:

1. `mid` = reference provider (`ekubo`: `get_price_x128_over_last(base, quote, period)` on the Ekubo oracle extension via `starknet_call`; `avnu`: midpoint of a two-way aggregator quote; `fixed`: tests).
2. Eligible: not expired, remaining > 0, buy limit ≥ mid, sell limit ≤ mid.
3. Matched = min(Σ buy remaining, Σ sell remaining). The lighter side is filled in full; the heavier side pro-rata on remaining size, floor, remainder to earliest arrivals one unit at a time (`allocate` is exact).
4. Allocations are zipped into pairwise fills (buyer, seller, size, price = mid). Self-crosses are skipped. Fills below the pair's `minFillBase` are dropped.
5. `settle_batch(batch_id, fills)` is sent from the operator account (or written to `matcher/data/` in dry-run).

There is no price discovery inside the pool. Nothing the matcher does changes the price; it can only choose not to cross.

## 5. Settlement contract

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
| who traded | hidden | behind STRK20 shield; hashes only in events | behind shield |
| price | — | = Ekubo mid, public by design | = Ekubo mid |
| validity (sigs, limits, band, overfill) | — | proved on chain | proved |

v0 trust: the operator sees opened intents in RAM and can censor. It cannot steal, misprice, or fabricate fills. v1 replaces plaintext calldata with an S-two client-side proof of a valid fill (sizes leave calldata); v2 adds threshold decryption so no single operator sees the book, and settlement on Starknet L1.

## 7. Risk parameters (defaults)

| param | default | cap |
|---|---|---|
| max_deviation_bps | 50 | 500 |
| oracle_period (s) | 60 | — |
| fee_bps | 0 | 30 |
| batch period | 60 s | — |

## 8. Deploying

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
