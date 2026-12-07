<p align="center"><img src="brand/mark.svg" width="96" alt="NoirStark"></p>
<h1 align="center">NoirStark</h1>
<p align="center"><b>The dark pool on Starknet.</b> Sealed intents · one price · shielded settlement.<br>
<a href="https://noirstark.vercel.app">noirstark.vercel.app</a> (noirstark.xyz soon) · <a href="https://noirstark.vercel.app/docs/">protocol</a> · <a href="https://noirstark.vercel.app/app/">terminal</a></p>

NoirStark is a midpoint dark pool. Orders are encrypted before they reach the matcher, every batch crosses at the Ekubo reference mid, and both legs settle inside STRK20 shielded balances. The Cairo settlement contract re-verifies every fill (signatures through the trader's own account contract, limits, expiry, remaining size, oracle band) so the matcher can censor but can never misprice, fabricate or overfill.

```
contracts/   Cairo 2.22 · NoirSettlement, interfaces (STRK20 facade, Ekubo oracle, SRC-6), mocks, tests
sdk/         SNIP-12 typed data, X25519+AES-GCM sealing, calldata encoders (browser + Node, 0 deps at runtime)
matcher/     node server: sealed intake, 60 s midpoint batches, settlement (dry-run or on chain)
app/         terminal (wallet signing, sealing, live tape; demo mode runs the auction in-browser)
docs/        protocol.md · the spec
brand/       mark (Higgsfield · Recraft vector), OG, banner, favicons
fonts/       Manrope + Spline Sans Mono (variable)
```

## Run it

```bash
# contracts
curl --proto '=https' --tlsv1.2 -sSf https://docs.swmansion.com/scarb/install.sh | sh
cd contracts && scarb build && scarb test        # 12 tests, incl. SNIP-12 hash parity with starknet.js

# sdk + matcher
cd sdk && npm i && npm test
cd ../matcher && npm i && npm test && REFERENCE=avnu node server.js   # http://localhost:8787

# site
npx serve .   # then open /app and point it at http://localhost:8787
```

## End to end on a Starknet node

```bash
starknet-devnet --seed 0 --port 5050 --accounts 3 --initial-balance 1000000000000000000000000
cd contracts && scarb build && cd ..
node deploy/deploy.mjs devnet                     # declares + deploys everything, writes deployments/devnet.json
# matcher in on-chain STRK20 mode against the devnet (operator = 2nd predeployed account)
MODE=strk20 REFERENCE=fixed BATCH_MS=10000 DEPLOYMENT=$PWD/deployments/devnet.json \
SETTLEMENT_ADDRESS=<anonymizer> OPERATOR_ADDRESS=<operator> OPERATOR_PRIVATE_KEY=<key> STARKNET_RPC=http://127.0.0.1:5050/rpc \
node matcher/server.js
node deploy/e2e.mjs                               # deposit → seal → cross → settle_batch on chain → claim into notes
```

`deploy/e2e-devnet.log` is a recorded run: two traders fund sealed intents through the (mock) STRK20 pool, the matcher crosses at the mid and settles on chain, both claim their fills into fresh notes. Same script targets Sepolia with `node deploy/deploy.mjs sepolia` once the deployer account is funded (see `deploy/README.md`).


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

## Status

v0: sealed book, STRK20-native settlement (`NoirAnonymizer`), full round trip verified on a Starknet devnet, **unaudited**, not yet on a public network. Roadmap in [docs/protocol.md](docs/protocol.md): v1 proof-based fills with S-two (sizes leave calldata), v2 threshold matcher and settlement on Starknet L1.

## Why Starknet

Account abstraction lets the contract verify any signature scheme by asking the account itself, including Falcon-512 post-quantum accounts. STRK20 gives every token a shielded mode with viewing keys. Ekubo's oracle extension gives the chain a mid it can read for itself. S-two makes client-side proofs of a valid fill realistic. A dark pool with those four pieces is a small protocol; without them it is a large one.

MIT
