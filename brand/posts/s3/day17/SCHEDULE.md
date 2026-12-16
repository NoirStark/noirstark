# 17 Dec 2026 · 6 posts · @NoirStarkHQ

Order as numbered. Update 07 (fee, u3.png) goes first whenever the matcher is back; these six follow.

## 01 · UPDATE 08 · 01-update-trust.png
Update 08: the trust model, written down.

One page on noirstark.com: what the matcher can do, what the owner can do, and the line of Cairo that stops everything else.

The matcher can see your intent and can refuse to cross it. It cannot move funds, pick a price, fabricate a fill, overfill, replay, or keep the fee. The owner can change the band (cap 500 bps), the fee (cap 30) and the operator. Nobody can upgrade the contract. There is no upgrade function.

noirstark.com/docs/trust

## 02 · TECH 10 · 02-tech-feeleg.png
Where the 10 bps come from.

The buyer pays exactly size × mid. The contract sends quote minus 10 bps to the seller and the 10 bps to the treasury, in the same transaction as the fill. The seller receives the mid minus the fee. That is the whole fee model.

No separate payment, no invoice, nothing to collect later. If the fill reverts, the fee reverts with it.

## 03 · TECH 11 · 03-tech-allowance.png
You approve the contract. Never the matcher.

Your ERC-20 allowance names the settlement contract. The matcher has no allowance on anything, and the contract only calls transfer_from inside a fill, after both signatures and the oracle check pass.

Three transfers exist in the whole settlement path: base to buyer, quote to seller, fee to treasury. The matcher's address appears in none of them. Revoke whenever you like.

## 04 · UPDATE 09 · 04-update-terminal-fee.png
Update 09: the terminal reads band and fee from the chain.

They used to be constants in the page. Now, before you sign, the terminal calls risk() on the settlement contract and shows what it got back: ±50 bps band, 10 bps fee, on the quote leg.

If the owner ever changes them, you see it in the ticket, not in a tweet.

noirstark.com/app

## 05 · TECH 12 · 05-tech-gas.png
A fill costs you zero gas.

You sign a message, not a transaction. The matcher submits the batch and the operator pays the gas for every fill in it. The first mainnet batch cost 1.29 STRK. The traders paid nothing.

The only transactions you ever pay for: one approval, and a cancel if you want one.

## 06 · TECH 13 · 06-tech-median.png
A pool mid is one swap away. A median is not.

We could have read the reference price from a DEX pool. One large swap moves it, every cross in the batch follows, and the swapper is on the other side of your fill.

Pragma's feeds are a median of independent sources. Moving the mid means moving several venues at once, and the contract refuses any feed with fewer than three sources or older than an hour.
