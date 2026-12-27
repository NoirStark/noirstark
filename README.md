<p align="center"><img src="brand/mark.svg" width="96" alt="NoirStark"></p>
<h1 align="center">NoirStark</h1>
<p align="center"><b>The dark pool on Starknet.</b> Sealed intents · one price · shielded settlement.<br>
<a href="https://www.noirstark.com">noirstark.com</a> · <a href="https://www.noirstark.com/docs/">protocol</a> · <a href="https://www.noirstark.com/docs/api.html">API</a> · <a href="https://www.noirstark.com/docs/trust.html">trust model</a> · <a href="https://www.noirstark.com/docs/roadmap.html">roadmap</a> · <a href="https://www.noirstark.com/app/">terminal</a> · <a href="https://www.noirstark.com/prints">prints</a> · <a href="https://www.noirstark.com/status">status</a></p>

NoirStark is a midpoint dark pool. Orders are encrypted before they reach the matcher, every batch crosses at an oracle reference mid the contract reads for itself (Pragma on mainnet), and both legs settle on chain: plain ERC-20 transfers in mainnet v0, STRK20 shielded balances on the Sepolia path. The Cairo settlement contract re-verifies every fill (signatures through the trader's own account contract, limits, expiry, remaining size, oracle band) so the matcher can censor but can never misprice, fabricate or overfill.

```
contracts/   Cairo 2.22 · NoirSettlement, interfaces (STRK20 facade, Ekubo oracle, SRC-6), mocks, tests
sdk/         SNIP-12 typed data, X25519+AES-GCM sealing, calldata encoders (browser + Node, 0 deps at runtime)
matcher/     node server: sealed intake, 60 s midpoint batches, settlement (dry-run or on chain)
mcp/         MCP server: the pool as tools for AI agents (read, prepare, seal, place, follow, cancel)
app/         terminal (wallet signing, sealing, live tape; demo mode runs the auction in-browser)
prints.html  every settled fill, read from FillSettled events in the browser (no server)
status.html  seventeen live checks against the chain and the matcher, run in the browser (no server)
docs/        protocol.md · the spec
brand/       mark (Higgsfield · Recraft vector), OG, banner, favicons
fonts/       Manrope + Spline Sans Mono (variable)
```

## Run it

```bash
# contracts
curl --proto '=https' --tlsv1.2 -sSf https://docs.swmansion.com/scarb/install.sh | sh
cd contracts && scarb build && scarb test        # 32 tests, incl. SNIP-12 hash parity with starknet.js

# sdk + matcher + mcp
cd sdk && npm i && npm test
cd ../mcp && npm i && npm test        # then add mcp/server.js to Claude Desktop, Claude Code or Cursor (see mcp/README.md)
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

## Status

v0 is live on Starknet mainnet since 8 Dec 2026: `NoirSettlement` with no upgrade path, eight pairs, 60 s batches at the Pragma mid, a 10 bps protocol fee to a public treasury. **Unaudited.** What the matcher and the owner can and cannot do is written down in the [trust model](https://www.noirstark.com/docs/trust.html); what comes next, with proof links, in the [roadmap](https://www.noirstark.com/docs/roadmap.html): v1 proof-based fills with S-two (sizes leave calldata), v2 threshold decryption and settlement on Starknet L1.

## Contributing

Issues and pull requests are welcome. Keep changes to the contract small and covered by a test in `contracts/tests`; anything that touches settlement logic needs a reproducible devnet run.

## Why Starknet

Account abstraction lets the contract verify any signature scheme by asking the account itself, including Falcon-512 post-quantum accounts. STRK20 gives every token a shielded mode with viewing keys. Ekubo's oracle extension gives the chain a mid it can read for itself. S-two makes client-side proofs of a valid fill realistic. A dark pool with those four pieces is a small protocol; without them it is a large one.

MIT
