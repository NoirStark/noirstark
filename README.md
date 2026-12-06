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

## Status

v0: sealed book, verified settlement, mainnet-ready contracts, **unaudited**, not yet deployed. Roadmap in [docs/protocol.md](docs/protocol.md): v1 proof-based fills with S-two (sizes leave calldata), v2 threshold matcher and settlement on Starknet L1.

## Why Starknet

Account abstraction lets the contract verify any signature scheme by asking the account itself, including Falcon-512 post-quantum accounts. STRK20 gives every token a shielded mode with viewing keys. Ekubo's oracle extension gives the chain a mid it can read for itself. S-two makes client-side proofs of a valid fill realistic. A dark pool with those four pieces is a small protocol; without them it is a large one.

MIT
