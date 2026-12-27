# NoirStark MCP server

Gives an AI agent the dark pool as tools. The agent reads the pairs, the oracle mid and the settled batches, prepares an order, and places it sealed. The sealing happens in this process, to the matcher's current X25519 key (it rotates every 10 minutes and is checked against the matcher's identity key first): the model that asked for the order, the transport and the chain do not see it before it is crossed.

Works with any MCP client: Claude Desktop, Claude Code, Cursor, or your own agent loop.

## Install

```sh
git clone https://github.com/NoirStark/noirstark
cd noirstark/mcp && npm i
```

Claude Desktop (`claude_desktop_config.json`) or Claude Code (`.mcp.json`):

```json
{
  "mcpServers": {
    "noirstark": {
      "command": "node",
      "args": ["/absolute/path/to/noirstark/mcp/server.js"],
      "env": {
        "STARKNET_ACCOUNT": "0x…",
        "STARKNET_PRIVATE_KEY": "0x…",
        "NOIRSTARK_MAX_SIZE": "{\"STRK\":\"100\",\"ETH\":\"0.05\",\"WBTC\":\"0.002\"}"
      }
    }
  }
}
```

Without `STARKNET_ACCOUNT` and `STARKNET_PRIVATE_KEY` the server is read-only: `health`, `pairs`, `mid`, `batches` still work, nothing can be signed.

## Tools

| Tool | What it does | On chain? |
|---|---|---|
| `health` | matcher up, chain, mode, settled batches (never the number of resting intents) | no |
| `pairs` | the eight pairs, token addresses, decimals, minimum fill | no |
| `mid` | the reference mid the contract will use for a pair, right now | read |
| `batches` | last settled batches: pair, fill count, time, settlement tx | no |
| `balances` | balances and allowances of the configured account | read |
| `prepare_order` | what `place_order` would do: mid, worst price, what you spend, balance and allowance checks. Signs nothing, sends nothing | read |
| `approve_allowance` | one `approve` tx so the settlement contract can pull a token | **tx** |
| `place_order` | sign the intent (SNIP-12), verify hash and signature against the contract, seal, submit. Returns `order_id` and `view_key` | signature |
| `order_status` | remaining, fills, settlement tx of one of your orders. Needs the `view_key` | no |
| `cancel_order` (returns the signed cancel receipt) | stop the matcher from crossing the order | no |

Order arguments: `pair` (`STRK/USDC`), `side` (`buy` or `sell`), `size` in base token, optional `limit_price` (quote per base) or `slippage_bps` (default 50, the band around the mid), `expiry_minutes` (default 30).

## Give it a small account

The private key sits in the environment of this process, so the agent can sign. Treat it like any hot key:

- a separate Starknet account with only what the agent should be able to trade, never a main wallet;
- `NOIRSTARK_MAX_SIZE` caps every single order per base token; the server refuses above it before signing;
- `place_order` refuses to send if the intent hash or the signature does not verify against the contract, if the matcher is not the mainnet account-mode matcher, or if balance or allowance do not cover the order;
- `approve_allowance` is the only tool that moves funds by itself (an `approve`), and only to the settlement contract. Everything else moves tokens only inside a batch the contract verifies.

What the matcher can and cannot do is in the [protocol](https://www.noirstark.com/docs/) and the [trust model](https://www.noirstark.com/docs/trust.html).

## Environment

| Variable | Default | Meaning |
|---|---|---|
| `STARKNET_ACCOUNT` | none | account address that signs and whose tokens move |
| `STARKNET_PRIVATE_KEY` | none | its private key |
| `STARKNET_RPC` | `deployments/mainnet.json` nodeUrl | Starknet JSON-RPC |
| `NOIRSTARK_MATCHER` | the hosted matcher | matcher base URL |
| `NOIRSTARK_MAX_SIZE` | `{"STRK":"100","ETH":"0.05","WBTC":"0.002","USDC":"0","USDT":"0"}` | per-order cap per base token, human units |

## Test

```sh
npm test
```

First order placed through this server on mainnet, 18 Dec 2026: 40 STRK bought at the mid, batch tx [`0x32f9…1e8`](https://voyager.online/tx/0x32f9c5fdc1b95d1cb5b1838be58bf5fc5c7800c47654a04eb6dfe7ba7ead1e8).
