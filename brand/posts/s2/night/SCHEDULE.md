# Overnight schedule · 10 posts · @NoirStarkHQ

Images in this folder, numbered in posting order. Suggested cadence: one every ~75 minutes starting 01:00 CET, so the two updates land at 01:00 and 06:00 and the tech posts fill the gaps. Shift freely, keep the order.

---

## 01 · 01:00 · UPDATE 05 · `01-update-oracle-panel.png`

Update 05: the oracle panel is live on noirstark.com.

Five pairs, their reference mids, and the health of every Pragma feed behind them: age and number of sources. Your browser reads it from the chain every 60 seconds, with the same call the contract makes before a fill.

If a feed is older than an hour or has fewer than three sources, the panel goes red and the contract refuses to settle. You can now see that for yourself.

noirstark.com

---

## 02 · 02:15 · TECH 01 · `02-tech-midpoint.png`

A dark pool has no price. It borrows one.

There is no book inside NoirStark and nothing to discover. Every batch crosses at the oracle mid: the buyer pays it, the seller receives it. The spread a lit venue would have charged does not exist here.

Your limit is only a safety rail. If the mid moves past it, you do not trade. You never trade worse than the mid.

---

## 03 · 03:30 · TECH 02 · `03-tech-prorata.png`

Pro-rata, not priority.

If buyers bring more size than sellers, every buyer fills the same fraction of their intent. No queue, no time priority, no reason to be first. Arriving a millisecond earlier buys you nothing, so nobody races.

What is left over stays sealed and waits for the next batch, until it fills or expires.

---

## 04 · 04:45 · TECH 03 · `04-tech-band.png`

The chain reads the mid. The matcher proposes.

A fill arrives with a price. Before anything moves, the contract calls the oracle on its own and checks the price sits within 50 bps of what it just read. Outside the band, the whole batch reverts.

The owner can tighten the band, never widen it past 500. There is no code path where the matcher's number is trusted.

---

## 05 · 06:00 · UPDATE 06 · `05-update-api.png`

Update 06: the matcher API is public.

The terminal is one client. Anything that can do X25519, AES-GCM and a SNIP-12 signature can be another. The whole surface is now documented: six endpoints, one envelope, one typed message.

Build a bot, a wallet integration, a different front end. The contract re-verifies every fill anyway, so a client cannot do harm it could not already do on chain.

noirstark.com/docs/api

---

## 06 · 07:15 · TECH 04 · `06-tech-replay.png`

Nothing replays.

Every batch carries an id the contract marks as seen. Every intent carries a running filled counter. A fill that would push an intent past its size, or a batch id that was already used, reverts before a single token moves.

Your signature authorises at most maxSize, once, across as many batches as it takes. Not one unit more.

---

## 07 · 08:30 · TECH 05 · `07-tech-envelope.png`

Sealed to one key, opened by one process.

Your client makes a fresh X25519 key for every order, derives a shared secret with the matcher's public key, and encrypts the intent with AES-GCM. The matcher is the only thing that can open it, and the ephemeral key is thrown away.

Inside travels one more secret: a view key you keep. It is the only credential for reading or cancelling the order later.

---

## 08 · 09:45 · TECH 06 · `08-tech-snip12.png`

Seven fields. Nothing else.

An intent is a SNIP-12 typed message. Your wallet shows every field before you sign, and the contract recomputes the exact same hash in Cairo before it trusts the signature. The JavaScript and the Cairo hash are pinned to each other by a test.

There is no blanket approval of "whatever the matcher sends". You sign a size, a side, a worst price and a deadline.

---

## 09 · 11:00 · TECH 07 · `09-tech-expiry.png`

Intents die on their own.

Every intent carries a deadline you chose. After it, the contract will not settle it, whatever the matcher sends. Nothing can get stuck, because nothing was ever locked: your tokens stay in your account until the moment a fill moves them.

Want it dead now? Tell the matcher with your view key, or call cancel_intent on chain and no operator can ever fill it.

---

## 10 · 12:15 · TECH 08 · `10-tech-oracle-math.png`

Two medians, one division.

Pragma publishes a median per asset in USD, aggregated from 8 to 11 sources. The adapter divides the base median by the quote median, fixes the decimals, and hands the contract a Q128 price in raw units. No single exchange decides the mid.

Feeds older than an hour or with fewer than three sources are rejected, and the fill with them.
