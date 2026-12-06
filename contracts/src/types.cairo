use starknet::ContractAddress;

pub const SIDE_BUY: u8 = 0;
pub const SIDE_SELL: u8 = 1;

/// A signed trading intent. Never published before settlement.
/// `limit_px_x128` and `max_size` are the only numbers the trader commits to.
#[derive(Copy, Drop, Serde, Debug, PartialEq)]
pub struct Intent {
    pub trader: ContractAddress,
    /// poseidon(base, quote): registered pair id.
    pub pair: felt252,
    /// 0 = buy base with quote, 1 = sell base for quote.
    pub side: u8,
    /// Max base size the trader is willing to cross, in base token units.
    pub max_size: u256,
    /// Worst acceptable price, quote per base, Q128.128 fixed point.
    pub limit_px_x128: u256,
    /// Unix seconds. Fills after this are rejected.
    pub expiry: u64,
    /// Random nonce; makes the intent hash unique.
    pub nonce: felt252,
}

/// One cross produced by the matcher: a buyer and a seller meet at `price_x128`
/// for `size` base units. Both intents travel with their SNIP-12 signatures.
#[derive(Drop, Serde)]
pub struct Fill {
    pub buy: Intent,
    pub buy_sig: Array<felt252>,
    pub sell: Intent,
    pub sell_sig: Array<felt252>,
    pub size: u256,
    pub price_x128: u256,
}

#[derive(Copy, Drop, Serde, starknet::Store, Debug, PartialEq)]
pub struct Pair {
    pub base: ContractAddress,
    pub quote: ContractAddress,
    pub enabled: bool,
}
