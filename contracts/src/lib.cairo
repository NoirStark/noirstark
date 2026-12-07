//! NoirStark · midpoint dark pool on Starknet.
//!
//! Pre-trade: nothing touches the chain. Traders sign SNIP-12 intents and send
//! them sealed (X25519 + AES-GCM) to the matcher.
//! Cross: every batch period the matcher crosses buys and sells at the external
//! reference mid (Ekubo oracle TWAP). No price discovery happens inside the pool,
//! so there is nothing to front-run.
//! Settlement: `NoirSettlement::settle_batch` re-verifies every fill on chain
//! (signatures, limits, expiry, remaining size, oracle band) and moves the two
//! legs inside the STRK20 shielded token. Balances and identities stay shielded.
pub mod interfaces;
pub mod types;
pub mod hashing;
pub mod math;
pub mod settlement;
pub mod mocks;
pub mod anonymizer;
pub mod mocks_pool;
pub mod pragma_oracle;
