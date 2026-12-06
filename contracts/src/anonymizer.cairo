//! NoirAnonymizer: the STRK20-native settlement path.
//!
//! STRK20 lets a helper contract receive shielded funds without ever learning who
//! sent them: the privacy pool withdraws tokens to the helper and calls its
//! `privacy_invoke` entry point; the helper later hands funds back by returning
//! `OpenNoteDeposit` instructions into open notes whose owner stays hidden.
//!
//! NoirStark uses that in three moves, all through the pool:
//!   Deposit (op 0)  the trader funds a sealed intent under a commitment. On chain:
//!                   pool → helper transfer, a commitment, a token, an amount. No address.
//!   settle_batch    the operator reveals matched intents and the contract re-verifies
//!                   every condition (limits, expiry, oracle band, escrow, no overfill).
//!                   Fills move escrow into claimable balances keyed by commitment.
//!   Claim (op 1)    the trader proves knowledge of the secret behind the commitment and
//!                   the helper returns the fills into fresh private notes.
//!   Refund (op 2)   after expiry, the unfilled remainder goes back the same way.
//!
//! The trader signs nothing with an account: the escrow itself is the authorization,
//! and the pool's proof is what put it there.
use starknet::ContractAddress;

#[derive(Copy, Drop, Serde, Debug, PartialEq)]
pub struct OpenNoteDeposit {
    pub note_id: felt252,
    pub token: ContractAddress,
    pub amount: u128,
}

/// What a trader commits to. `key = poseidon('NoirStark.key', secret)`; the secret
/// never leaves the trader until Claim.
#[derive(Copy, Drop, Serde, Debug, PartialEq)]
pub struct SealedIntent {
    pub pair: felt252,
    pub side: u8,
    pub max_size: u256,
    pub limit_px_x128: u256,
    pub expiry: u64,
    pub key: felt252,
}

#[derive(Drop, Serde)]
pub struct SealedFill {
    pub buy: SealedIntent,
    pub sell: SealedIntent,
    pub size: u256,
    pub price_x128: u256,
}

pub const OP_DEPOSIT: u8 = 0;
pub const OP_CLAIM: u8 = 1;
pub const OP_REFUND: u8 = 2;

#[starknet::interface]
pub trait IERC20<T> {
    fn approve(ref self: T, spender: ContractAddress, amount: u256) -> bool;
    fn balance_of(self: @T, account: ContractAddress) -> u256;
    fn transfer(ref self: T, recipient: ContractAddress, amount: u256) -> bool;
}

#[starknet::interface]
pub trait INoirAnonymizer<T> {
    /// Called by the STRK20 privacy pool only. Calldata is deserialised straight into
    /// these parameters by the pool.
    ///   op 0 Deposit: commitment, token, amount (already transferred to this contract).
    ///   op 1 Claim:   commitment, secret, note_id_base, note_id_quote.
    ///   op 2 Refund:  intent fields + secret, note_id_base, note_id_quote (after expiry).
    fn privacy_invoke(
        ref self: T,
        op: u8,
        commitment: felt252,
        token: ContractAddress,
        amount: u128,
        intent: SealedIntent,
        secret: felt252,
        note_id_base: felt252,
        note_id_quote: felt252,
    ) -> Span<OpenNoteDeposit>;
    fn settle_batch(ref self: T, batch_id: felt252, fills: Array<SealedFill>);
    fn register_pair(ref self: T, base: ContractAddress, quote: ContractAddress) -> felt252;
    fn set_pair_enabled(ref self: T, pair: felt252, enabled: bool);
    fn set_operator(ref self: T, operator: ContractAddress);
    fn set_risk(ref self: T, max_deviation_bps: u16, oracle_period: u64, fee_bps: u16);
    fn sweep_fees(ref self: T, token: ContractAddress, to: ContractAddress);
    fn commitment_of(self: @T, intent: SealedIntent) -> felt252;
    fn key_of_secret(self: @T, secret: felt252) -> felt252;
    fn escrow_of(self: @T, commitment: felt252, token: ContractAddress) -> u256;
    fn spent_of(self: @T, commitment: felt252) -> u256;
    fn filled_of(self: @T, commitment: felt252) -> u256;
    fn claimable_of(self: @T, commitment: felt252) -> (u256, u256);
    fn pair_of(self: @T, pair: felt252) -> crate::types::Pair;
    fn pool(self: @T) -> ContractAddress;
    fn operator(self: @T) -> ContractAddress;
    fn batches_settled(self: @T) -> u64;
}

pub fn key_of(secret: felt252) -> felt252 {
    core::poseidon::poseidon_hash_span(array!['NoirStark.key', secret].span())
}

pub fn commitment(i: @SealedIntent) -> felt252 {
    core::poseidon::poseidon_hash_span(
        array![
            'NoirStark.intent.v1',
            *i.pair,
            (*i.side).into(),
            (*i.max_size).low.into(),
            (*i.max_size).high.into(),
            (*i.limit_px_x128).low.into(),
            (*i.limit_px_x128).high.into(),
            (*i.expiry).into(),
            *i.key,
        ]
            .span(),
    )
}

#[starknet::contract]
pub mod NoirAnonymizer {
    use core::num::traits::Zero;
    use starknet::storage::{
        Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess,
    };
    use starknet::{ContractAddress, get_block_timestamp, get_caller_address, get_contract_address};
    use super::{
        IERC20Dispatcher, IERC20DispatcherTrait, INoirAnonymizer, OP_CLAIM, OP_DEPOSIT, OP_REFUND,
        OpenNoteDeposit, SealedFill, SealedIntent, commitment, key_of,
    };
    use crate::hashing;
    use crate::interfaces::{IEkuboOracleDispatcher, IEkuboOracleDispatcherTrait};
    use crate::math;
    use crate::types::{Pair, SIDE_BUY, SIDE_SELL};

    const MAX_DEVIATION_CAP_BPS: u16 = 500;
    const MAX_FEE_CAP_BPS: u16 = 30;

    #[storage]
    struct Storage {
        owner: ContractAddress,
        operator: ContractAddress,
        pool: ContractAddress,
        oracle: ContractAddress,
        max_deviation_bps: u16,
        oracle_period: u64,
        fee_bps: u16,
        pairs: Map<felt252, Pair>,
        // (commitment, token) → amount the pool delivered for that intent
        escrow: Map<(felt252, ContractAddress), u256>,
        // commitment → input consumed by fills (quote for buys, base for sells)
        spent: Map<felt252, u256>,
        // commitment → base filled
        filled: Map<felt252, u256>,
        // commitment → key revealed at settlement (so Claim needs no intent fields)
        key_of_commitment: Map<felt252, felt252>,
        in_token_of: Map<felt252, ContractAddress>,
        claim_base: Map<felt252, u256>,
        claim_quote: Map<felt252, u256>,
        base_token_of: Map<felt252, ContractAddress>,
        quote_token_of: Map<felt252, ContractAddress>,
        closed: Map<felt252, bool>,
        fees: Map<ContractAddress, u256>,
        batch_seen: Map<felt252, bool>,
        batches_settled: u64,
    }

    #[event]
    #[derive(Drop, starknet::Event)]
    pub enum Event {
        Deposited: Deposited,
        BatchSettled: BatchSettled,
        FillSettled: FillSettled,
        Claimed: Claimed,
        Refunded: Refunded,
        PairRegistered: PairRegistered,
    }

    #[derive(Drop, starknet::Event)]
    pub struct Deposited {
        #[key]
        pub commitment: felt252,
        pub token: ContractAddress,
        pub amount: u256,
    }

    #[derive(Drop, starknet::Event)]
    pub struct BatchSettled {
        #[key]
        pub batch_id: felt252,
        pub fills: u32,
        pub timestamp: u64,
    }

    #[derive(Drop, starknet::Event)]
    pub struct FillSettled {
        #[key]
        pub batch_id: felt252,
        #[key]
        pub pair: felt252,
        pub buy: felt252,
        pub sell: felt252,
        pub size: u256,
        pub price_x128: u256,
    }

    #[derive(Drop, starknet::Event)]
    pub struct Claimed {
        #[key]
        pub commitment: felt252,
    }

    #[derive(Drop, starknet::Event)]
    pub struct Refunded {
        #[key]
        pub commitment: felt252,
    }

    #[derive(Drop, starknet::Event)]
    pub struct PairRegistered {
        #[key]
        pub pair: felt252,
        pub base: ContractAddress,
        pub quote: ContractAddress,
    }

    #[constructor]
    fn constructor(
        ref self: ContractState,
        owner: ContractAddress,
        operator: ContractAddress,
        pool: ContractAddress,
        oracle: ContractAddress,
        max_deviation_bps: u16,
        oracle_period: u64,
        fee_bps: u16,
    ) {
        assert(!owner.is_zero() && !pool.is_zero() && !oracle.is_zero(), 'NOIR: zero address');
        assert(max_deviation_bps <= MAX_DEVIATION_CAP_BPS, 'NOIR: band too wide');
        assert(fee_bps <= MAX_FEE_CAP_BPS, 'NOIR: fee too high');
        assert(oracle_period > 0, 'NOIR: zero period');
        self.owner.write(owner);
        self.operator.write(operator);
        self.pool.write(pool);
        self.oracle.write(oracle);
        self.max_deviation_bps.write(max_deviation_bps);
        self.oracle_period.write(oracle_period);
        self.fee_bps.write(fee_bps);
    }

    #[abi(embed_v0)]
    impl NoirAnonymizerImpl of INoirAnonymizer<ContractState> {
        fn privacy_invoke(
            ref self: ContractState,
            op: u8,
            commitment: felt252,
            token: ContractAddress,
            amount: u128,
            intent: SealedIntent,
            secret: felt252,
            note_id_base: felt252,
            note_id_quote: felt252,
        ) -> Span<OpenNoteDeposit> {
            assert(get_caller_address() == self.pool.read(), 'NOIR: caller not pool');
            if op == OP_DEPOSIT {
                assert(commitment != 0 && amount > 0, 'NOIR: bad deposit');
                assert(!self.closed.read(commitment), 'NOIR: closed');
                let a: u256 = amount.into();
                let cur = self.escrow.read((commitment, token));
                self.escrow.write((commitment, token), cur + a);
                self.emit(Deposited { commitment, token, amount: a });
                return array![].span();
            }
            if op == OP_CLAIM {
                // Only the holder of the secret can claim; the key was revealed at settlement.
                let key = self.key_of_commitment.read(commitment);
                assert(key != 0, 'NOIR: nothing settled');
                assert(key_of(secret) == key, 'NOIR: bad secret');
                let out = self._payout(commitment, note_id_base, note_id_quote, false);
                self.emit(Claimed { commitment });
                return out;
            }
            assert(op == OP_REFUND, 'NOIR: bad op');
            // Refund needs the full intent: the chain may never have seen it.
            let c = super::commitment(@intent);
            assert(c == commitment, 'NOIR: commitment mismatch');
            assert(key_of(secret) == intent.key, 'NOIR: bad secret');
            assert(intent.expiry <= get_block_timestamp(), 'NOIR: not expired');
            let pair = self.pairs.read(intent.pair);
            assert(!pair.base.is_zero(), 'NOIR: unknown pair');
            // make the pair tokens known for the payout even if nothing was ever settled
            self.base_token_of.write(commitment, pair.base);
            self.quote_token_of.write(commitment, pair.quote);
            self
                .in_token_of
                .write(commitment, if intent.side == SIDE_BUY {
                    pair.quote
                } else {
                    pair.base
                });
            let out = self._payout(commitment, note_id_base, note_id_quote, true);
            self.emit(Refunded { commitment });
            out
        }

        fn settle_batch(ref self: ContractState, batch_id: felt252, fills: Array<SealedFill>) {
            assert(get_caller_address() == self.operator.read(), 'NOIR: not operator');
            assert(!self.batch_seen.read(batch_id), 'NOIR: batch replay');
            assert(fills.len() > 0, 'NOIR: empty batch');
            self.batch_seen.write(batch_id, true);
            let now = get_block_timestamp();
            let n = fills.len();
            let mut fills = fills;
            let mut i: u32 = 0;
            while i < n {
                let f = fills.pop_front().unwrap();
                self._settle(batch_id, f, now);
                i += 1;
            }
            self.batches_settled.write(self.batches_settled.read() + 1);
            self.emit(BatchSettled { batch_id, fills: n, timestamp: now });
        }

        fn register_pair(
            ref self: ContractState, base: ContractAddress, quote: ContractAddress,
        ) -> felt252 {
            self._only_owner();
            assert(!base.is_zero() && !quote.is_zero() && base != quote, 'NOIR: bad tokens');
            let id = hashing::pair_id(base, quote);
            assert(self.pairs.read(id).base.is_zero(), 'NOIR: pair exists');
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
        }

        fn set_operator(ref self: ContractState, operator: ContractAddress) {
            self._only_owner();
            self.operator.write(operator);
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
        }

        fn sweep_fees(ref self: ContractState, token: ContractAddress, to: ContractAddress) {
            self._only_owner();
            let amt = self.fees.read(token);
            self.fees.write(token, 0);
            if amt > 0 {
                assert(IERC20Dispatcher { contract_address: token }.transfer(to, amt), 'NOIR: fee');
            }
        }

        fn commitment_of(self: @ContractState, intent: SealedIntent) -> felt252 {
            commitment(@intent)
        }
        fn key_of_secret(self: @ContractState, secret: felt252) -> felt252 {
            key_of(secret)
        }
        fn escrow_of(self: @ContractState, commitment: felt252, token: ContractAddress) -> u256 {
            self.escrow.read((commitment, token))
        }
        fn spent_of(self: @ContractState, commitment: felt252) -> u256 {
            self.spent.read(commitment)
        }
        fn filled_of(self: @ContractState, commitment: felt252) -> u256 {
            self.filled.read(commitment)
        }
        fn claimable_of(self: @ContractState, commitment: felt252) -> (u256, u256) {
            (self.claim_base.read(commitment), self.claim_quote.read(commitment))
        }
        fn pair_of(self: @ContractState, pair: felt252) -> Pair {
            self.pairs.read(pair)
        }
        fn pool(self: @ContractState) -> ContractAddress {
            self.pool.read()
        }
        fn operator(self: @ContractState) -> ContractAddress {
            self.operator.read()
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

        fn _mid(self: @ContractState, p: Pair) -> u256 {
            IEkuboOracleDispatcher { contract_address: self.oracle.read() }
                .get_price_x128_over_last(p.base, p.quote, self.oracle_period.read())
        }

        /// Verify one fill against both commitments and move escrow into claimables.
        fn _settle(ref self: ContractState, batch_id: felt252, f: SealedFill, now: u64) {
            let SealedFill { buy, sell, size, price_x128 } = f;
            assert(size > 0 && price_x128 > 0, 'NOIR: zero fill');
            assert(buy.side == SIDE_BUY && sell.side == SIDE_SELL, 'NOIR: sides');
            assert(buy.pair == sell.pair, 'NOIR: pair mismatch');
            let pair = self.pairs.read(buy.pair);
            assert(!pair.base.is_zero() && pair.enabled, 'NOIR: pair disabled');
            assert(buy.expiry > now && sell.expiry > now, 'NOIR: expired');
            assert(price_x128 <= buy.limit_px_x128, 'NOIR: buy limit');
            assert(price_x128 >= sell.limit_px_x128, 'NOIR: sell limit');
            let mid = self._mid(pair);
            assert(
                math::within_band(price_x128, mid, self.max_deviation_bps.read()),
                'NOIR: off reference',
            );
            let bc = commitment(@buy);
            let sc = commitment(@sell);
            assert(bc != sc, 'NOIR: self cross');
            assert(!self.closed.read(bc) && !self.closed.read(sc), 'NOIR: closed');

            // remaining size
            let bf = self.filled.read(bc);
            let sf = self.filled.read(sc);
            assert(bf + size <= buy.max_size, 'NOIR: buy overfill');
            assert(sf + size <= sell.max_size, 'NOIR: sell overfill');

            // escrow must cover each side's input
            let quote_amt = math::quote_amount(size, price_x128);
            assert(quote_amt > 0, 'NOIR: dust');
            let bs = self.spent.read(bc);
            let ss = self.spent.read(sc);
            assert(bs + quote_amt <= self.escrow.read((bc, pair.quote)), 'NOIR: buy escrow');
            assert(ss + size <= self.escrow.read((sc, pair.base)), 'NOIR: sell escrow');

            // book it
            let fee = math::fee_amount(quote_amt, self.fee_bps.read());
            self.spent.write(bc, bs + quote_amt);
            self.spent.write(sc, ss + size);
            self.filled.write(bc, bf + size);
            self.filled.write(sc, sf + size);
            self.claim_base.write(bc, self.claim_base.read(bc) + size);
            self.claim_quote.write(sc, self.claim_quote.read(sc) + quote_amt - fee);
            if fee > 0 {
                self.fees.write(pair.quote, self.fees.read(pair.quote) + fee);
            }
            self.key_of_commitment.write(bc, buy.key);
            self.key_of_commitment.write(sc, sell.key);
            self.in_token_of.write(bc, pair.quote);
            self.in_token_of.write(sc, pair.base);
            self.base_token_of.write(bc, pair.base);
            self.quote_token_of.write(bc, pair.quote);
            self.base_token_of.write(sc, pair.base);
            self.quote_token_of.write(sc, pair.quote);

            self
                .emit(
                    FillSettled { batch_id, pair: buy.pair, buy: bc, sell: sc, size, price_x128 },
                );
        }

        /// Hand everything owed to a commitment back into open notes: fills, and (on
        /// refund) the unspent escrow. Closes the commitment.
        fn _payout(
            ref self: ContractState,
            c: felt252,
            note_id_base: felt252,
            note_id_quote: felt252,
            include_unspent: bool,
        ) -> Span<OpenNoteDeposit> {
            assert(!self.closed.read(c), 'NOIR: closed');
            self.closed.write(c, true);
            let base = self.base_token_of.read(c);
            let quote = self.quote_token_of.read(c);
            let mut owed_base = self.claim_base.read(c);
            let mut owed_quote = self.claim_quote.read(c);
            if include_unspent {
                let in_tok = self.in_token_of.read(c);
                let unspent = self.escrow.read((c, in_tok)) - self.spent.read(c);
                if in_tok == base {
                    owed_base += unspent;
                } else {
                    owed_quote += unspent;
                }
            }
            self.claim_base.write(c, 0);
            self.claim_quote.write(c, 0);
            let pool = self.pool.read();
            let me = get_contract_address();
            let mut out: Array<OpenNoteDeposit> = array![];
            if owed_base > 0 {
                assert(IERC20Dispatcher { contract_address: base }.approve(pool, owed_base), 'NOIR: approve');
                out
                    .append(
                        OpenNoteDeposit {
                            note_id: note_id_base, token: base, amount: owed_base.try_into().unwrap(),
                        },
                    );
            }
            if owed_quote > 0 {
                assert(IERC20Dispatcher { contract_address: quote }.approve(pool, owed_quote), 'NOIR: approve');
                out
                    .append(
                        OpenNoteDeposit {
                            note_id: note_id_quote, token: quote, amount: owed_quote.try_into().unwrap(),
                        },
                    );
            }
            let _ = me;
            out.span()
        }
    }
}
