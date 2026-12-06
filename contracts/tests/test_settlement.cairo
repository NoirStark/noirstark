//! Integration tests: deploy mocks + NoirSettlement and run real batches.
use noirstark::interfaces::{
    INoirSettlementDispatcher, INoirSettlementDispatcherTrait, IShieldedTokenDispatcher,
    IShieldedTokenDispatcherTrait,
};
use noirstark::math::x128;
use noirstark::types::{Fill, Intent, SIDE_BUY, SIDE_SELL};
use snforge_std::{
    ContractClassTrait, DeclareResultTrait, declare, start_cheat_block_timestamp_global,
    start_cheat_caller_address, stop_cheat_caller_address,
};
use starknet::ContractAddress;

const BUYER_SECRET: felt252 = 0x111;
const SELLER_SECRET: felt252 = 0x222;
const E18: u256 = 1_000_000_000_000_000_000;

#[derive(Copy, Drop)]
struct Env {
    settlement: INoirSettlementDispatcher,
    base: IShieldedTokenDispatcher,
    quote: IShieldedTokenDispatcher,
    buyer: ContractAddress,
    seller: ContractAddress,
    owner: ContractAddress,
    operator: ContractAddress,
    pair: felt252,
    mid: u256,
}

fn deploy(name: ByteArray, calldata: Array<felt252>) -> ContractAddress {
    let cls = declare(name).unwrap().contract_class();
    let (addr, _) = cls.deploy(@calldata).unwrap();
    addr
}

fn mint(token: ContractAddress, to: ContractAddress, amount: u256) {
    starknet::syscalls::call_contract_syscall(
        token, selector!("mint"), array![to.into(), amount.low.into(), amount.high.into()].span(),
    )
        .unwrap();
}

fn setup() -> Env {
    start_cheat_block_timestamp_global(1_000_000);
    let owner: ContractAddress = 0xA11CE.try_into().unwrap();
    let operator: ContractAddress = 0x0BE.try_into().unwrap();
    let treasury: ContractAddress = 0x7EA.try_into().unwrap();
    let mid = x128() / 10; // 0.1 quote per base
    let base = deploy("MockShieldedToken", array![]);
    let quote = deploy("MockShieldedToken", array![]);
    let oracle = deploy("MockOracle", array![mid.low.into(), mid.high.into()]);
    let buyer = deploy("MockAccount", array![BUYER_SECRET]);
    let seller = deploy("MockAccount", array![SELLER_SECRET]);
    let settlement_addr = deploy(
        "NoirSettlement",
        array![
            owner.into(), operator.into(), oracle.into(), treasury.into(), 50, 60, 0,
        ],
    );
    let settlement = INoirSettlementDispatcher { contract_address: settlement_addr };
    start_cheat_caller_address(settlement_addr, owner);
    let pair = settlement.register_pair(base, quote);
    stop_cheat_caller_address(settlement_addr);

    // balances and approvals, as the accounts themselves
    mint(base, seller, 10_000 * E18);
    mint(quote, buyer, 10_000 * E18);
    let base_t = IShieldedTokenDispatcher { contract_address: base };
    let quote_t = IShieldedTokenDispatcher { contract_address: quote };
    start_cheat_caller_address(base, seller);
    base_t.shielded_approve(settlement_addr, 10_000 * E18);
    stop_cheat_caller_address(base);
    start_cheat_caller_address(quote, buyer);
    quote_t.shielded_approve(settlement_addr, 10_000 * E18);
    stop_cheat_caller_address(quote);

    Env { settlement, base: base_t, quote: quote_t, buyer, seller, owner, operator, pair, mid }
}

fn intents(env: @Env, buy_size: u256, sell_size: u256) -> (Intent, Intent) {
    let buy = Intent {
        trader: *env.buyer,
        pair: *env.pair,
        side: SIDE_BUY,
        max_size: buy_size,
        limit_px_x128: *env.mid + *env.mid / 100, // +1 %
        expiry: 2_000_000,
        nonce: 0xB1,
    };
    let sell = Intent {
        trader: *env.seller,
        pair: *env.pair,
        side: SIDE_SELL,
        max_size: sell_size,
        limit_px_x128: *env.mid - *env.mid / 100, // -1 %
        expiry: 2_000_000,
        nonce: 0x51,
    };
    (buy, sell)
}

fn fill(buy: Intent, sell: Intent, size: u256, price: u256) -> Fill {
    Fill {
        buy, buy_sig: array![BUYER_SECRET], sell, sell_sig: array![SELLER_SECRET], size, price_x128: price,
    }
}

fn settle(env: @Env, batch: felt252, fills: Array<Fill>) {
    start_cheat_caller_address(*env.settlement.contract_address, *env.operator);
    (*env.settlement).settle_batch(batch, fills);
    stop_cheat_caller_address(*env.settlement.contract_address);
}

#[test]
fn happy_path_moves_both_legs_at_the_mid() {
    let env = setup();
    let (buy, sell) = intents(@env, 1_000 * E18, 1_000 * E18);
    settle(@env, 0x1, array![fill(buy, sell, 1_000 * E18, env.mid)]);
    assert_eq!(env.base.shielded_balance_of(env.buyer), 1_000 * E18);
    assert_eq!(env.base.shielded_balance_of(env.seller), 9_000 * E18);
    // 1000 base at 0.1 = 100 quote, minus at most 1 wei of Q128 rounding
    let q = env.quote.shielded_balance_of(env.seller);
    assert!(q <= 100 * E18 && q + 1 >= 100 * E18, "quote leg");
    assert_eq!(env.quote.shielded_balance_of(env.buyer) + q, 10_000 * E18);
    assert_eq!(env.settlement.batches_settled(), 1);
    let h = env.settlement.intent_hash(buy);
    assert_eq!(env.settlement.filled_of(h), 1_000 * E18);
}

#[test]
fn partial_fills_accumulate_up_to_max_size() {
    let env = setup();
    let (buy, sell) = intents(@env, 1_000 * E18, 5_000 * E18);
    settle(@env, 0x1, array![fill(buy, sell, 600 * E18, env.mid)]);
    settle(@env, 0x2, array![fill(buy, sell, 400 * E18, env.mid)]);
    assert_eq!(env.base.shielded_balance_of(env.buyer), 1_000 * E18);
}

#[test]
#[should_panic(expected: 'NOIR: buy overfill')]
fn overfill_reverts() {
    let env = setup();
    let (buy, sell) = intents(@env, 1_000 * E18, 5_000 * E18);
    settle(@env, 0x1, array![fill(buy, sell, 600 * E18, env.mid)]);
    settle(@env, 0x2, array![fill(buy, sell, 500 * E18, env.mid)]);
}

#[test]
#[should_panic(expected: 'NOIR: off reference')]
fn price_outside_oracle_band_reverts() {
    let env = setup();
    let (buy, sell) = intents(@env, 1_000 * E18, 1_000 * E18);
    let px = env.mid + env.mid * 8 / 1000; // +80 bps, inside both limits, outside the 50 bps band
    settle(@env, 0x1, array![fill(buy, sell, 1_000 * E18, px)]);
}

#[test]
#[should_panic(expected: 'NOIR: buy signature')]
fn wrong_signature_reverts() {
    let env = setup();
    let (buy, sell) = intents(@env, 1_000 * E18, 1_000 * E18);
    let mut f = fill(buy, sell, 1_000 * E18, env.mid);
    f.buy_sig = array![0xBAD];
    settle(@env, 0x1, array![f]);
}

#[test]
#[should_panic(expected: 'NOIR: batch replay')]
fn batch_id_replay_reverts() {
    let env = setup();
    let (buy, sell) = intents(@env, 1_000 * E18, 5_000 * E18);
    settle(@env, 0x1, array![fill(buy, sell, 100 * E18, env.mid)]);
    settle(@env, 0x1, array![fill(buy, sell, 100 * E18, env.mid)]);
}

#[test]
#[should_panic(expected: 'NOIR: not operator')]
fn only_operator_settles() {
    let env = setup();
    let (buy, sell) = intents(@env, 1_000 * E18, 1_000 * E18);
    start_cheat_caller_address(env.settlement.contract_address, env.owner);
    env.settlement.settle_batch(0x1, array![fill(buy, sell, 1_000 * E18, env.mid)]);
}

#[test]
#[should_panic(expected: 'NOIR: buy cancelled')]
fn cancelled_intent_cannot_fill() {
    let env = setup();
    let (buy, sell) = intents(@env, 1_000 * E18, 1_000 * E18);
    start_cheat_caller_address(env.settlement.contract_address, env.buyer);
    env.settlement.cancel_intent(buy);
    stop_cheat_caller_address(env.settlement.contract_address);
    settle(@env, 0x1, array![fill(buy, sell, 1_000 * E18, env.mid)]);
}

#[test]
#[should_panic(expected: 'NOIR: buy expired')]
fn expired_intent_reverts() {
    let env = setup();
    let (buy, sell) = intents(@env, 1_000 * E18, 1_000 * E18);
    start_cheat_block_timestamp_global(3_000_000);
    settle(@env, 0x1, array![fill(buy, sell, 1_000 * E18, env.mid)]);
}
