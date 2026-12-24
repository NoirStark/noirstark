# Trust model

What each party in NoirStark v0 can and cannot do, with the line of Cairo that enforces it. Contract: `NoirSettlement` on Starknet mainnet, `0x2f670c7bbd1ddee48691c6c2abb6ddcaeafc78304468d4105160440dbdfafe`. The contract has **no upgrade function**: there is no `replace_class`, no proxy. What is deployed is what runs.

## The matcher (operator)

The matcher runs off chain. It receives sealed envelopes, opens them with an X25519 key that rotates every 10 minutes and is dropped afterwards (the secret kept in its environment only signs receipts and seal keys), builds a batch every 60 seconds and submits the fills to the contract. It is the only party that sees the book before a cross, and it is the only party that can call `settle_batch`.

| Action | Can it? | Enforced by |
|---|---|---|
| See your side, size and limit before the cross | **Yes.** v0 has a single operator that opens every envelope. | v2 replaces this with threshold decryption. |
| Refuse to include your intent, or delay it | **Yes.** It can censor. Your intent expires on its own, so nothing is stuck. | `expiry` in the signed intent. |
| Move your funds without a fill | No. It has no allowance. You approve the **contract**, and the contract only pulls inside a fill you signed. | `transfer_from` is called by the contract, inside `settle_batch`, after both signatures pass. |
| Settle at a price of its choosing | No. The contract reads the oracle mid on its own and rejects any fill outside the band (50 bps, cap 500). | `reference_mid_x128` and the deviation check before every fill. |
| Fabricate a fill, or change a size | No. Both intents are hashed and both signatures are verified by the traders' own accounts (SRC-6). | `is_valid_signature` on buyer and seller. |
| Fill more than you signed for | No. Filled size per intent is tracked on chain and capped at `max_size`. | `filled` map, `NOIR: buy overfill` / `sell overfill`. |
| Settle the same batch twice | No. Batch ids are recorded on chain. | `batch_seen`. |
| Fill a cancelled intent | No. You can cancel on chain at any time. | `cancel_intent`, `cancelled` map. |
| Keep the fee | No. The fee comes out of the quote leg and goes to the treasury in the same transaction. | `fee leg`, `treasury` storage. |

## The owner

The owner is a separate account. It cannot settle anything. It can:

| Action | Bound |
|---|---|
| Register a pair, enable or disable it | Only new pairs; cannot change an existing pair's tokens. |
| Change the operator | Any address. A new operator inherits exactly the limits above. |
| Change the oracle band | `max_deviation_bps` ≤ 500. |
| Change the fee | `fee_bps` ≤ 30. Currently 10. |
| Change the treasury | Any address. The current one is public and listed on the home page. |
| Upgrade the contract | **No.** There is no upgrade path. |

## The oracle

Prices come from Pragma's median feeds. The contract refuses to settle if a feed is older than one hour or has fewer than three sources. The reference mid is derived on chain, from the same call you can make yourself (the oracle panel on the home page does exactly that).

## You

You sign a SNIP-12 typed message with your own account. The message fixes the pair, the side, the maximum size, the worst price, the expiry and a nonce. Nothing in it can be edited after signing without breaking the hash. You grant an ERC-20 allowance to the contract, not to the matcher, and you can revoke it at any time.

## What is still trusted in v0

- The operator sees opened intents and can censor. Mitigation: expiry, and threshold decryption in v2.
- Fill sizes appear in calldata at settlement. Mitigation: client-side proofs in v1.
- The code is unaudited.

Everything else is checked by the contract.
