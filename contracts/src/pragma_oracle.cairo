//! PragmaOracle: exposes the Ekubo-style `get_price_x128_over_last(base, quote, period)`
//! on top of Pragma spot medians, so NoirSettlement can use a multi-source oracle
//! where Ekubo's oracle pools are thin or stale.
//!
//! price_x128 = P(base/USD) / P(quote/USD) · 10^quote_dec / 10^base_dec · 2^128,
//! i.e. quote raw units per base raw unit, Q128.128, exactly what the matcher and the
//! settlement contract expect. Rejects feeds older than `max_age` or with too few sources.
use starknet::ContractAddress;

#[derive(Copy, Drop, Serde)]
pub enum DataType {
    SpotEntry: felt252,
    FutureEntry: (felt252, u64),
    GenericEntry: felt252,
}

#[derive(Copy, Drop, Serde)]
pub struct PragmaPricesResponse {
    pub price: u128,
    pub decimals: u32,
    pub last_updated_timestamp: u64,
    pub num_sources_aggregated: u32,
    pub expiration_timestamp: Option<u64>,
}

#[starknet::interface]
pub trait IPragma<T> {
    fn get_data_median(self: @T, data_type: DataType) -> PragmaPricesResponse;
}

#[derive(Copy, Drop, Serde, starknet::Store, Debug, PartialEq)]
pub struct Feed {
    pub pair_id: felt252, // e.g. 'STRK/USD'
    pub token_decimals: u8,
}

#[starknet::interface]
pub trait IPragmaOracle<T> {
    fn get_price_x128_over_last(
        self: @T, base_token: ContractAddress, quote_token: ContractAddress, period: u64,
    ) -> u256;
    fn register_feed(ref self: T, token: ContractAddress, pair_id: felt252, token_decimals: u8);
    fn set_limits(ref self: T, max_age: u64, min_sources: u32);
    fn feed_of(self: @T, token: ContractAddress) -> Feed;
    fn pragma(self: @T) -> ContractAddress;
}

pub fn pow10(n: u32) -> u256 {
    let mut r: u256 = 1;
    let mut i = 0;
    while i < n {
        r = r * 10;
        i += 1;
    }
    r
}

#[starknet::contract]
pub mod PragmaOracle {
    use core::num::traits::Zero;
    use starknet::storage::{
        Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess,
    };
    use starknet::{ContractAddress, get_block_timestamp, get_caller_address};
    use super::{
        DataType, Feed, IPragmaDispatcher, IPragmaDispatcherTrait, IPragmaOracle,
        PragmaPricesResponse, pow10,
    };

    const X128: u256 = 0x100000000000000000000000000000000;

    #[storage]
    struct Storage {
        owner: ContractAddress,
        pragma: ContractAddress,
        feeds: Map<ContractAddress, Feed>,
        max_age: u64,
        min_sources: u32,
    }

    #[constructor]
    fn constructor(
        ref self: ContractState,
        owner: ContractAddress,
        pragma: ContractAddress,
        max_age: u64,
        min_sources: u32,
    ) {
        assert(!owner.is_zero() && !pragma.is_zero(), 'PRAGMA: zero address');
        self.owner.write(owner);
        self.pragma.write(pragma);
        self.max_age.write(max_age);
        self.min_sources.write(min_sources);
    }

    #[abi(embed_v0)]
    impl Impl of IPragmaOracle<ContractState> {
        fn get_price_x128_over_last(
            self: @ContractState,
            base_token: ContractAddress,
            quote_token: ContractAddress,
            period: u64,
        ) -> u256 {
            let b = self.feeds.read(base_token);
            let q = self.feeds.read(quote_token);
            assert(b.pair_id != 0 && q.pair_id != 0, 'PRAGMA: unknown token');
            let pb = self._median(b.pair_id);
            let pq = self._median(q.pair_id);
            // (pb / 10^pb.dec) / (pq / 10^pq.dec) * 10^q.dec / 10^b.dec * 2^128
            let num: u256 = pb.price.into()
                * X128
                * pow10(pq.decimals + q.token_decimals.into());
            let den: u256 = pq.price.into() * pow10(pb.decimals + b.token_decimals.into());
            assert(den > 0, 'PRAGMA: zero quote');
            num / den
        }

        fn register_feed(
            ref self: ContractState, token: ContractAddress, pair_id: felt252, token_decimals: u8,
        ) {
            assert(get_caller_address() == self.owner.read(), 'PRAGMA: not owner');
            self.feeds.write(token, Feed { pair_id, token_decimals });
        }

        fn set_limits(ref self: ContractState, max_age: u64, min_sources: u32) {
            assert(get_caller_address() == self.owner.read(), 'PRAGMA: not owner');
            self.max_age.write(max_age);
            self.min_sources.write(min_sources);
        }

        fn feed_of(self: @ContractState, token: ContractAddress) -> Feed {
            self.feeds.read(token)
        }

        fn pragma(self: @ContractState) -> ContractAddress {
            self.pragma.read()
        }
    }

    #[generate_trait]
    impl Internal of InternalTrait {
        fn _median(self: @ContractState, pair_id: felt252) -> PragmaPricesResponse {
            let r = IPragmaDispatcher { contract_address: self.pragma.read() }
                .get_data_median(DataType::SpotEntry(pair_id));
            assert(r.price > 0, 'PRAGMA: zero price');
            assert(r.num_sources_aggregated >= self.min_sources.read(), 'PRAGMA: few sources');
            let now = get_block_timestamp();
            assert(r.last_updated_timestamp + self.max_age.read() >= now, 'PRAGMA: stale');
            r
        }
    }
}

/// Test double for Pragma.
#[starknet::contract]
pub mod MockPragma {
    use starknet::storage::{Map, StorageMapReadAccess, StorageMapWriteAccess};
    use super::{DataType, IPragma, PragmaPricesResponse};

    #[storage]
    struct Storage {
        prices: Map<felt252, (u128, u32, u64, u32)>,
    }

    #[external(v0)]
    fn set(
        ref self: ContractState, pair_id: felt252, price: u128, decimals: u32, updated: u64, sources: u32,
    ) {
        self.prices.write(pair_id, (price, decimals, updated, sources));
    }

    #[abi(embed_v0)]
    impl Impl of IPragma<ContractState> {
        fn get_data_median(self: @ContractState, data_type: DataType) -> PragmaPricesResponse {
            let id = match data_type {
                DataType::SpotEntry(id) => id,
                DataType::FutureEntry((id, _)) => id,
                DataType::GenericEntry(id) => id,
            };
            let (price, decimals, updated, sources) = self.prices.read(id);
            PragmaPricesResponse {
                price,
                decimals,
                last_updated_timestamp: updated,
                num_sources_aggregated: sources,
                expiration_timestamp: Option::None,
            }
        }
    }
}
