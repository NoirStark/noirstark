//! NoirSettlement: the public-settlement path (mainnet v0). Traders approve it as an
//! ERC-20 spender; legs move with plain `transfer_from`. Pre-trade privacy only.
//! It trusts nobody. The matcher proposes fills; the contract re-derives every
//! condition a fill needs and reverts the whole batch on the first bad one.
#[starknet::contract]
pub mod NoirSettlement {
    use core::num::traits::Zero;
    use starknet::storage::{
        Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess,
    };
    use starknet::{ContractAddress, get_block_timestamp, get_caller_address, get_tx_info};
    use crate::hashing;
    use crate::interfaces::{
        IERC20TransferDispatcher, IERC20TransferDispatcherTrait, IEkuboOracleDispatcher,
        IEkuboOracleDispatcherTrait, INoirSettlement, ISRC6Dispatcher, ISRC6DispatcherTrait,
    };
    use crate::math;
    use crate::types::{Fill, Intent, Pair, SIDE_BUY, SIDE_SELL};

    const VALID: felt252 = 'VALID';
    const MAX_DEVIATION_CAP_BPS: u16 = 500; // 5 %: the pool is a midpoint venue, not a market maker
    const MAX_FEE_CAP_BPS: u16 = 30;

    #[storage]
    struct Storage {
        owner: ContractAddress,
        operator: ContractAddress,
        treasury: ContractAddress,
        oracle: ContractAddress,
        max_deviation_bps: u16,
        oracle_period: u64,
        fee_bps: u16,
        pairs: Map<felt252, Pair>,
        filled: Map<felt252, u256>,
        cancelled: Map<felt252, bool>,
        batch_seen: Map<felt252, bool>,
        batches_settled: u64,
    }

    #[event]
    #[derive(Drop, starknet::Event)]
    pub enum Event {
        BatchSettled: BatchSettled,
        FillSettled: FillSettled,
        IntentCancelled: IntentCancelled,
        PairRegistered: PairRegistered,
        PairToggled: PairToggled,
        OperatorChanged: OperatorChanged,
        RiskChanged: RiskChanged,
    }

    #[derive(Drop, starknet::Event)]
    pub struct BatchSettled {
        #[key]
        pub batch_id: felt252,
        pub fills: u32,
        pub timestamp: u64,
    }

    /// Post-trade print. Identities stay behind the STRK20 shield; the print
    /// carries the two intent hashes so each trader can recognise their own fill
    /// with their viewing key, and nobody else can.
    #[derive(Drop, starknet::Event)]
    pub struct FillSettled {
        #[key]
        pub batch_id: felt252,
        #[key]
        pub pair: felt252,
        pub buy_hash: felt252,
        pub sell_hash: felt252,
        pub size: u256,
        pub price_x128: u256,
    }

    #[derive(Drop, starknet::Event)]
    pub struct IntentCancelled {
        #[key]
        pub intent_hash: felt252,
        pub trader: ContractAddress,
    }

    #[derive(Drop, starknet::Event)]
    pub struct PairRegistered {
        #[key]
        pub pair: felt252,
        pub base: ContractAddress,
        pub quote: ContractAddress,
    }

    #[derive(Drop, starknet::Event)]
    pub struct PairToggled {
        #[key]
        pub pair: felt252,
        pub enabled: bool,
    }

    #[derive(Drop, starknet::Event)]
    pub struct OperatorChanged {
        pub operator: ContractAddress,
    }

    #[derive(Drop, starknet::Event)]
    pub struct RiskChanged {
        pub max_deviation_bps: u16,
        pub oracle_period: u64,
        pub fee_bps: u16,
    }

    #[constructor]
    fn constructor(
        ref self: ContractState,
        owner: ContractAddress,
        operator: ContractAddress,
        oracle: ContractAddress,
        treasury: ContractAddress,
        max_deviation_bps: u16,
        oracle_period: u64,
        fee_bps: u16,
    ) {
        assert(!owner.is_zero(), 'NOIR: zero owner');
        assert(!oracle.is_zero(), 'NOIR: zero oracle');
        assert(max_deviation_bps <= MAX_DEVIATION_CAP_BPS, 'NOIR: band too wide');
        assert(fee_bps <= MAX_FEE_CAP_BPS, 'NOIR: fee too high');
        assert(oracle_period > 0, 'NOIR: zero period');
        self.owner.write(owner);
        self.operator.write(operator);
        self.oracle.write(oracle);
        self.treasury.write(treasury);
        self.max_deviation_bps.write(max_deviation_bps);
        self.oracle_period.write(oracle_period);
        self.fee_bps.write(fee_bps);
    }

    #[abi(embed_v0)]
    impl NoirSettlementImpl of INoirSettlement<ContractState> {
        fn settle_batch(ref self: ContractState, batch_id: felt252, fills: Array<Fill>) {
            assert(get_caller_address() == self.operator.read(), 'NOIR: not operator');
            assert(!self.batch_seen.read(batch_id), 'NOIR: batch replay');
            assert(fills.len() > 0, 'NOIR: empty batch');
            self.batch_seen.write(batch_id, true);

            let now = get_block_timestamp();
            let chain_id = get_tx_info().unbox().chain_id;
            let n = fills.len();
            let mut fills = fills;
            let mut i: u32 = 0;
            while i < n {
                let fill = fills.pop_front().unwrap();
                self._settle_fill(batch_id, fill, now, chain_id);
                i += 1;
            }
            self.batches_settled.write(self.batches_settled.read() + 1);
            self.emit(BatchSettled { batch_id, fills: n, timestamp: now });
        }

        fn cancel_intent(ref self: ContractState, intent: Intent) {
            assert(get_caller_address() == intent.trader, 'NOIR: not trader');
            let chain_id = get_tx_info().unbox().chain_id;
            let h = hashing::intent_message_hash(@intent, chain_id);
            self.cancelled.write(h, true);
            self.emit(IntentCancelled { intent_hash: h, trader: intent.trader });
        }

        fn register_pair(
            ref self: ContractState, base: ContractAddress, quote: ContractAddress,
        ) -> felt252 {
            self._only_owner();
            assert(!base.is_zero() && !quote.is_zero(), 'NOIR: zero token');
            assert(base != quote, 'NOIR: same token');
            let id = hashing::pair_id(base, quote);
            let existing = self.pairs.read(id);
            assert(existing.base.is_zero(), 'NOIR: pair exists');
            self.pairs.write(id, Pair { base, quote, enabled: true });
            self.emit(PairRegistered { pair: id, base, quote });
            id
        }

        fn set_pair_enabled(ref self: ContractState, pair: felt252, enabled: bool) {
            self._only_owner();
            let mut p = self.pairs.read(pair);
            assert(!p.base.is_zero(), 'NOIR: unknown pair');
            p.enabled = enabled;
            self.pairs.write(pair, p);
            self.emit(PairToggled { pair, enabled });
        }

        fn set_operator(ref self: ContractState, operator: ContractAddress) {
            self._only_owner();
            self.operator.write(operator);
            self.emit(OperatorChanged { operator });
        }

        fn set_risk(
            ref self: ContractState, max_deviation_bps: u16, oracle_period: u64, fee_bps: u16,
        ) {
            self._only_owner();
            assert(max_deviation_bps <= MAX_DEVIATION_CAP_BPS, 'NOIR: band too wide');
            assert(fee_bps <= MAX_FEE_CAP_BPS, 'NOIR: fee too high');
            assert(oracle_period > 0, 'NOIR: zero period');
            self.max_deviation_bps.write(max_deviation_bps);
            self.oracle_period.write(oracle_period);
            self.fee_bps.write(fee_bps);
            self.emit(RiskChanged { max_deviation_bps, oracle_period, fee_bps });
        }

        fn set_treasury(ref self: ContractState, treasury: ContractAddress) {
            self._only_owner();
            self.treasury.write(treasury);
        }

        fn intent_hash(self: @ContractState, intent: Intent) -> felt252 {
            let chain_id = get_tx_info().unbox().chain_id;
            hashing::intent_message_hash(@intent, chain_id)
        }

        fn filled_of(self: @ContractState, intent_hash: felt252) -> u256 {
            self.filled.read(intent_hash)
        }

        fn is_cancelled(self: @ContractState, intent_hash: felt252) -> bool {
            self.cancelled.read(intent_hash)
        }

        fn pair_of(self: @ContractState, pair: felt252) -> Pair {
            self.pairs.read(pair)
        }

        fn pair_id(self: @ContractState, base: ContractAddress, quote: ContractAddress) -> felt252 {
            hashing::pair_id(base, quote)
        }

        fn reference_mid_x128(self: @ContractState, pair: felt252) -> u256 {
            let p = self.pairs.read(pair);
            assert(!p.base.is_zero(), 'NOIR: unknown pair');
            self._oracle_mid(p)
        }

        fn operator(self: @ContractState) -> ContractAddress {
            self.operator.read()
        }

        fn owner(self: @ContractState) -> ContractAddress {
            self.owner.read()
        }

        fn risk(self: @ContractState) -> (u16, u64, u16) {
            (self.max_deviation_bps.read(), self.oracle_period.read(), self.fee_bps.read())
        }

        fn batches_settled(self: @ContractState) -> u64 {
            self.batches_settled.read()
        }
    }

    #[generate_trait]
    impl Internal of InternalTrait {
        fn _only_owner(self: @ContractState) {
            assert(get_caller_address() == self.owner.read(), 'NOIR: not owner');
        }

        fn _oracle_mid(self: @ContractState, p: Pair) -> u256 {
            IEkuboOracleDispatcher { contract_address: self.oracle.read() }
                .get_price_x128_over_last(p.base, p.quote, self.oracle_period.read())
        }

        /// Verify and execute one fill. Reverts on anything the matcher got wrong.
        fn _settle_fill(
            ref self: ContractState, batch_id: felt252, fill: Fill, now: u64, chain_id: felt252,
        ) {
            let Fill { buy, buy_sig, sell, sell_sig, size, price_x128 } = fill;

            // 1. shape
            assert(size > 0, 'NOIR: zero size');
            assert(price_x128 > 0, 'NOIR: zero price');
            assert(buy.side == SIDE_BUY, 'NOIR: buy side');
            assert(sell.side == SIDE_SELL, 'NOIR: sell side');
            assert(buy.pair == sell.pair, 'NOIR: pair mismatch');
            assert(buy.trader != sell.trader, 'NOIR: self cross');
            let pair = self.pairs.read(buy.pair);
            assert(!pair.base.is_zero() && pair.enabled, 'NOIR: pair disabled');

            // 2. time
            assert(buy.expiry > now, 'NOIR: buy expired');
            assert(sell.expiry > now, 'NOIR: sell expired');

            // 3. price: inside both limits and inside the oracle band
            assert(price_x128 <= buy.limit_px_x128, 'NOIR: buy limit');
            assert(price_x128 >= sell.limit_px_x128, 'NOIR: sell limit');
            let mid = self._oracle_mid(pair);
            assert(
                math::within_band(price_x128, mid, self.max_deviation_bps.read()),
                'NOIR: off reference',
            );

            // 4. identity: hashes, cancellations, remaining size, signatures
            let buy_hash = hashing::intent_message_hash(@buy, chain_id);
            let sell_hash = hashing::intent_message_hash(@sell, chain_id);
            assert(!self.cancelled.read(buy_hash), 'NOIR: buy cancelled');
            assert(!self.cancelled.read(sell_hash), 'NOIR: sell cancelled');
            let buy_filled = self.filled.read(buy_hash);
            let sell_filled = self.filled.read(sell_hash);
            assert(buy_filled + size <= buy.max_size, 'NOIR: buy overfill');
            assert(sell_filled + size <= sell.max_size, 'NOIR: sell overfill');
            assert(
                ISRC6Dispatcher { contract_address: buy.trader }
                    .is_valid_signature(buy_hash, buy_sig) == VALID,
                'NOIR: buy signature',
            );
            assert(
                ISRC6Dispatcher { contract_address: sell.trader }
                    .is_valid_signature(sell_hash, sell_sig) == VALID,
                'NOIR: sell signature',
            );
            self.filled.write(buy_hash, buy_filled + size);
            self.filled.write(sell_hash, sell_filled + size);

            // 5. legs, inside the shield. Fee (if any) is taken on the quote leg.
            let quote_amt = math::quote_amount(size, price_x128);
            assert(quote_amt > 0, 'NOIR: dust');
            let fee = math::fee_amount(quote_amt, self.fee_bps.read());
            let base_tok = IERC20TransferDispatcher { contract_address: pair.base };
            let quote_tok = IERC20TransferDispatcher { contract_address: pair.quote };
            assert(
                base_tok.transfer_from(sell.trader, buy.trader, size), 'NOIR: base leg',
            );
            assert(
                quote_tok.transfer_from(buy.trader, sell.trader, quote_amt - fee),
                'NOIR: quote leg',
            );
            if fee > 0 {
                let treasury = self.treasury.read();
                assert(!treasury.is_zero(), 'NOIR: no treasury');
                assert(
                    quote_tok.transfer_from(buy.trader, treasury, fee), 'NOIR: fee leg',
                );
            }

            self
                .emit(
                    FillSettled {
                        batch_id, pair: buy.pair, buy_hash, sell_hash, size, price_x128,
                    },
                );
        }
    }
}
