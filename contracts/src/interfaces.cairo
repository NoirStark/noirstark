use starknet::ContractAddress;
use crate::types::{Fill, Intent, Pair};

/// SRC-6 account interface, used to verify intent signatures on chain.
#[starknet::interface]
pub trait ISRC6<TState> {
    fn is_valid_signature(self: @TState, hash: felt252, signature: Array<felt252>) -> felt252;
}

/// Minimal surface of a STRK20 shielded token NoirStark relies on.
/// STRK20 exposes ERC-20 semantics in public mode and note-based shielded
/// balances in shielded mode; the settlement contract only ever calls the
/// shielded leg. The adapter binding to the production STRK20 ABI is a
/// one-file change (see docs/protocol.md § Settlement).
#[starknet::interface]
pub trait IShieldedToken<TState> {
    fn shielded_transfer_from(
        ref self: TState, sender: ContractAddress, recipient: ContractAddress, amount: u256,
    ) -> bool;
    fn shielded_balance_of(self: @TState, account: ContractAddress) -> u256;
    fn shielded_approve(ref self: TState, spender: ContractAddress, amount: u256) -> bool;
}

/// Plain ERC-20 surface used by the public-settlement path (`NoirSettlement`):
/// mainnet STRK and USDC both expose snake_case `transfer_from`.
#[starknet::interface]
pub trait IERC20Transfer<TState> {
    fn transfer_from(
        ref self: TState, sender: ContractAddress, recipient: ContractAddress, amount: u256,
    ) -> bool;
    fn balance_of(self: @TState, account: ContractAddress) -> u256;
    fn allowance(self: @TState, owner: ContractAddress, spender: ContractAddress) -> u256;
}

/// Ekubo oracle extension: time-weighted price of `base_token` in `quote_token`
/// over the last `period` seconds, Q128.128.
#[starknet::interface]
pub trait IEkuboOracle<TState> {
    fn get_price_x128_over_last(
        self: @TState, base_token: ContractAddress, quote_token: ContractAddress, period: u64,
    ) -> u256;
}

#[starknet::interface]
pub trait INoirSettlement<TState> {
    // --- matcher ---
    fn settle_batch(ref self: TState, batch_id: felt252, fills: Array<Fill>);
    // --- traders ---
    fn cancel_intent(ref self: TState, intent: Intent);
    // --- admin ---
    fn register_pair(ref self: TState, base: ContractAddress, quote: ContractAddress) -> felt252;
    fn set_pair_enabled(ref self: TState, pair: felt252, enabled: bool);
    fn set_operator(ref self: TState, operator: ContractAddress);
    fn set_risk(ref self: TState, max_deviation_bps: u16, oracle_period: u64, fee_bps: u16);
    fn set_treasury(ref self: TState, treasury: ContractAddress);
    // --- views ---
    fn intent_hash(self: @TState, intent: Intent) -> felt252;
    fn filled_of(self: @TState, intent_hash: felt252) -> u256;
    fn is_cancelled(self: @TState, intent_hash: felt252) -> bool;
    fn pair_of(self: @TState, pair: felt252) -> Pair;
    fn pair_id(self: @TState, base: ContractAddress, quote: ContractAddress) -> felt252;
    fn reference_mid_x128(self: @TState, pair: felt252) -> u256;
    fn operator(self: @TState) -> ContractAddress;
    fn owner(self: @TState) -> ContractAddress;
    fn risk(self: @TState) -> (u16, u64, u16);
    fn batches_settled(self: @TState) -> u64;
}
