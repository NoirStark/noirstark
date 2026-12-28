# Roadmap

What is live, what is being built, and what comes after. Dates are targets, not promises. An item only moves to "shipped" with a transaction or a page you can check yourself.

## Shipped · v0 · December 2026

| Item | Proof |
|---|---|
| `NoirSettlement` on Starknet mainnet, no upgrade path | [contract](https://voyager.online/contract/0x2f670c7bbd1ddee48691c6c2abb6ddcaeafc78304468d4105160440dbdfafe) |
| Five pairs: STRK/ETH, STRK/WBTC, STRK/USDC, ETH/USDC, WBTC/USDC, all read through the Pragma adapter | [pairs](./#deployed-starknet-mainnet) |
| Sealed intents (X25519 + AES-256-GCM), 60 s batch cross at the oracle mid, 50 bps band enforced by the contract | [protocol](./) |
| Hosted matcher and public API | [API](api.html) |
| First mainnet cross, 8 Dec 2026 | [tx](https://voyager.online/tx/0x4476a664382a7cb9004ae00b7a26faf1b51d5f89133e97e7c2745fb9b53ed4c) |
| Terminal that reads band and fee from the chain | [terminal](../app/) |
| Protocol fee of 10 bps (cap 30) to a public treasury, 16 Dec 2026 | [tx](https://voyager.online/tx/0x1fabf6cd04fc0ab28a3c283ff77eec53c90e9c87215897d737b312b475b44ec) |
| Trust model, line by line | [trust](trust.html) |
| Code open sourced, 18 Dec 2026 | [github.com/NoirStark/noirstark](https://github.com/NoirStark/noirstark) |
| MCP server: AI agents place sealed orders as tools. First agent order crossed on mainnet, 18 Dec 2026 | [mcp/](https://github.com/NoirStark/noirstark/tree/main/mcp) · [tx](https://voyager.online/tx/0x32f9c5fdc1b95d1cb5b1838be58bf5fc5c7800c47654a04eb6dfe7ba7ead1e8) |
| Prints page: every fill read from `FillSettled` events in the browser, no server, 18 Dec 2026 | [prints](../prints) |
| SDK distributed from the domain: tarball + sha256 + git tag, no registry account, 18 Dec 2026 | [sdk/](https://github.com/NoirStark/noirstark/tree/sdk-v0.1.0/sdk) |
| Status page: thirteen checks run in your browser, seven against the chain and six against the matcher, with the matcher's claims cross-checked on chain, 19 Dec 2026 | [status](../status) |
| Health without a count: the API no longer says how many intents are resting, 20 Dec 2026 | [health](https://matcher-production-5790583a.up.railway.app/v1/health) · [status](../status) |
| Drawn batch close: each cross is scheduled 60 s ± 15 s after the previous one and the draw is never served, so nobody can time the last order into a batch, 21 Dec 2026 | [health](https://matcher-production-5790583a.up.railway.app/v1/health) · [status](../status) |
| OpenAPI 3.1 description of the matcher API, 21 Dec 2026 | [openapi.json](https://www.noirstark.com/openapi.json) |
| Prints page: every fill downloadable as CSV, full hashes and raw integers, built in the browser from the chain, 21 Dec 2026 | [prints](../prints) |
| llms.txt: the project in one plain-text file for agents and crawlers, 21 Dec 2026 | [llms.txt](https://www.noirstark.com/llms.txt) |
| Committed draw: the second each batch closes is derived from a seed the matcher commits to before the window opens and reveals after the close. Anyone can recompute it; the status page does, 22 Dec 2026 | [draw](https://matcher-production-5790583a.up.railway.app/v1/draw) · [status](../status) |
| Window receipts: every accepted order comes back with an Ed25519-signed statement of its hash, its arrival time and the commitment of the window it entered. `sdk/receipt.js` verifies it in the browser, 22 Dec 2026 | [API](api.html) · [sdk](https://github.com/NoirStark/noirstark/tree/main/sdk) |
| Replay guard: a second envelope with the same intent hash is refused with 409 instead of resting twice, 22 Dec 2026 | [API](api.html) |
| Fixed-size envelopes: the plaintext is padded to a 1,024-byte bucket before encryption, so the length of a sealed order says nothing about its size, limit, expiry or pair, 24 Dec 2026 | [API](api.html) · [sdk/seal.js](https://github.com/NoirStark/noirstark/blob/main/sdk/seal.js) |
| Rotating seal keys: the key traders seal to is generated in memory, signed by the matcher's identity key, rotated every 10 minutes and dropped one period later. The secret in the environment seals nothing. A key leaked later opens nothing, 24 Dec 2026 | [pubkey](https://matcher-production-5790583a.up.railway.app/v1/pubkey) · [status](../status) · [sdk/sealkey.js](https://github.com/NoirStark/noirstark/blob/main/sdk/sealkey.js) |
| Cancel receipts: stopping an order returns an Ed25519 statement of its hash, the time and the open window, under its own domain, so a cancel can be proved to have landed before a close, 24 Dec 2026 | [API](api.html) · [sdk/receipt.js](https://github.com/NoirStark/noirstark/blob/main/sdk/receipt.js) |
| Terminal verifies receipts: every window receipt and cancel receipt is checked in the browser against the matcher's identity key and shown next to the order, 24 Dec 2026 | [terminal](../app/) |
| Signed closes: every revealed window close carries an Ed25519 statement of its commit, seed, open and close times and the settled transactions, so the receipts traders hold resolve to a close the matcher cannot deny or move, 25 Dec 2026 | [draw](https://matcher-production-5790583a.up.railway.app/v1/draw) · [status](../status) · [sdk/receipt.js](https://github.com/NoirStark/noirstark/blob/main/sdk/receipt.js) |
| Privacy, two leaks closed: the view key travels only in a header (a `?view=` URL is refused), and a batch settled on chain is never written to disk, so no file holds order ids, sizes or signatures, 26 Dec 2026 | [API](api.html) · [matcher/lib/settle.js](https://github.com/NoirStark/noirstark/blob/main/matcher/lib/settle.js) |
| Chain from the RPC, nowhere else: matcher, MCP, status page, terminal and deploy script take the chain id from `starknet_chainId`; a node that disagrees with the pairs file stops the matcher; any Starknet network, the coming L1 testnet included, is one `STARKNET_RPC` away, 27 Dec 2026 | [pubkey](https://matcher-production-5790583a.up.railway.app/v1/pubkey) · [matcher/lib/chain.js](https://github.com/NoirStark/noirstark/blob/main/matcher/lib/chain.js) |
| Price feeds checked at the source: the status page reads every feed behind the live pairs from Pragma's own contract (sources, age) against the adapter's limits read from its storage, and prices every pair through the adapter; `deploy/feeds.mjs` runs the same test for candidate feeds before a pair is added, 27 Dec 2026 | [status](../status) · [deploy/feeds.mjs](https://github.com/NoirStark/noirstark/blob/main/deploy/feeds.mjs) |
| USDT as a quote: USDT/USD feed registered on the adapter (6 Pragma sources) and STRK/USDT, ETH/USDT, WBTC/USDT registered on NoirSettlement, 27 Dec 2026 | [tx](https://voyager.online/tx/0x2350ecc700de77b70ca8471b149dd93ac3bde25dfc7baef7a4f5e010e06457e) · [pairs](./#deployed-starknet-mainnet) |
| The terminal prices every pair at its own size: the reference mid is quoted for 0.01 WBTC, 0.1 ETH or 1 000 STRK (not 1 000 of any base), decimals follow the size of the price, and `pairs.json` carries all eight pairs so the demo mode matches the chain, 29 Dec 2026 | [terminal](../app/) · [app/index.html](https://github.com/NoirStark/noirstark/blob/main/app/index.html) |
| $NOIRSTARK on Solana, verified on Bond | [bond.rip](https://bond.rip/t/C2A448QC7tWqjn2XPSkaWVfaLPFnVEfJa4PYMkSjnoir) |

## Building · now

- **Buyback and burn.** Protocol fees buy $NOIRSTARK and burn it. Every leg gets a receipt: treasury out, swap, burn tx. Posted, not described.
- **Shielded settlement on mainnet.** The STRK20 path runs on Sepolia today. Mainnet waits for pool access (screener attestation). When it lands, token legs stop being plain ERC-20 transfers and addresses leave settlement entirely.
- **Security review of `NoirSettlement`** before v1 replaces it. Scope published when it starts.

## v1 · Q1 2027

- **Proof-based fills.** The contract verifies a client-side proof (S-two) that a fill is valid, instead of reading sizes from calldata. Sizes leave the chain. Hashes, price and the fact that a fill happened remain.
- **strkBTC pairs and Endur LSTs.**
- **Session keys in the terminal.** Sign once per session, not once per intent.

## v2 · after Starknet L1

- **Threshold decryption.** The matcher key is split across operators. No single party opens an envelope, so no single party can read the book or censor it alone.
- **Settlement on Starknet L1.** Starknet is building a hash-only, post-quantum L1, proposed to be secured by proof-of-work merge-mined with Bitcoin (testnet announced for January 2027, mainnet targeted for Q1 2027). NoirStark stays on L2 and takes the stronger settlement when it is live.

### What is ready for the L1 today

Nothing in the stack names a chain. The matcher asks its RPC for `starknet_chainId` at startup and refuses to run against a node that disagrees with its pairs file. The MCP server does the same. The status page compares the matcher's chain with the chain its own RPC reports. The terminal shows whatever chain the matcher serves. The deploy script takes any network name with `STARKNET_RPC` and writes `deployments/<name>.json`. The chain id sits inside the SNIP-12 domain every account signs, so a mainnet intent cannot be replayed on the L1 or anywhere else. What is not known yet, and so not promised: whether the L1 runs the same Cairo class as mainnet. If it does, the same class hash declares on day one of the testnet.
- **Falcon accounts by default.** Post-quantum signatures already verify through `is_valid_signature`; the terminal will default to them.

## Not on the roadmap

- A token with rights over the protocol. $NOIRSTARK confers none.
- A lit book or price discovery inside the pool. The mid comes from outside and stays there.
- An upgrade path for the deployed contract. New versions are new contracts, announced and documented.
