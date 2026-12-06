//! STRK20 path: deposit through the (mock) pool, settle, claim into notes, refund.
use noirstark::anonymizer::{
    INoirAnonymizerDispatcher, INoirAnonymizerDispatcherTrait, OP_CLAIM, OP_DEPOSIT, OP_REFUND,
    SealedFill, SealedIntent,
};
use noirstark::math::x128;
use noirstark::mocks_pool::{
    IMockERC20Dispatcher, IMockERC20DispatcherTrait, IMockPoolDispatcher,
    IMockPoolDispatcherTrait,
};
use noirstark::types::{SIDE_BUY, SIDE_SELL};
use snforge_std::{
    ContractClassTrait, DeclareResultTrait, declare, start_cheat_block_timestamp_global,
    start_cheat_caller_address, stop_cheat_caller_address,
};
use starknet::{ContractAddress, SyscallResultTrait};

const E18: u256 = 1_000_000_000_000_000_000;
const BUY_SECRET: felt252 = 0xB0B;
const SELL_SECRET: felt252 = 0x5E11;

#[derive(Copy, Drop)]
struct Env {
    noir: INoirAnonymizerDispatcher,
    pool: IMockPoolDispatcher,
    base: IMockERC20Dispatcher,
    quote: IMockERC20Dispatcher,
    owner: ContractAddress,
    operator: ContractAddress,
    alice: ContractAddress, // note owner stand-ins (never seen by the helper)
    bob: ContractAddress,
    pair: felt252,
    mid: u256,
}

fn deploy(name: ByteArray, calldata: Array<felt252>) -> ContractAddress {
    let cls = declare(name).unwrap().contract_class();
    let (addr, _) = cls.deploy(@calldata).unwrap();
    addr
}

fn setup() -> Env {
    start_cheat_block_timestamp_global(1_000_000);
    let owner: ContractAddress = 0xA11CE.try_into().unwrap();
    let operator: ContractAddress = 0x0BE.try_into().unwrap();
    let alice: ContractAddress = 0xA1.try_into().unwrap();
    let bob: ContractAddress = 0xB0.try_into().unwrap();
    let mid = x128() / 10;
    let base = deploy("MockERC20", array![]);
    let quote = deploy("MockERC20", array![]);
    let oracle = deploy("MockOracle", array![mid.low.into(), mid.high.into()]);
    let pool = deploy("MockPool", array![]);
    let noir_addr = deploy(
        "NoirAnonymizer",
        array![owner.into(), operator.into(), pool.into(), oracle.into(), 50, 60, 0],
    );
    let noir = INoirAnonymizerDispatcher { contract_address: noir_addr };
    start_cheat_caller_address(noir_addr, owner);
    let pair = noir.register_pair(base, quote);
    stop_cheat_caller_address(noir_addr);
    // the pool holds the shielded funds
    let base_t = IMockERC20Dispatcher { contract_address: base };
    let quote_t = IMockERC20Dispatcher { contract_address: quote };
    base_t.mint(pool, 1_000_000 * E18);
    quote_t.mint(pool, 1_000_000 * E18);
    Env {
        noir, pool: IMockPoolDispatcher { contract_address: pool }, base: base_t, quote: quote_t,
        owner, operator, alice, bob, pair, mid,
    }
}

fn intent(env: @Env, side: u8, size: u256, secret: felt252) -> SealedIntent {
    let limit = if side == SIDE_BUY {
        *env.mid + *env.mid / 100
    } else {
        *env.mid - *env.mid / 100
    };
    SealedIntent {
        pair: *env.pair,
        side,
        max_size: size,
        limit_px_x128: limit,
        expiry: 2_000_000,
        key: (*env.noir).key_of_secret(secret),
    }
}

fn zero_intent() -> SealedIntent {
    SealedIntent { pair: 0, side: 0, max_size: 0, limit_px_x128: 0, expiry: 0, key: 0 }
}

fn ser_intent(i: SealedIntent) -> Array<felt252> {
    let mut out = array![];
    Serde::serialize(@i, ref out);
    out
}

/// privacy_invoke calldata: op, commitment, token, amount, intent(8), secret, note_base, note_quote
fn calldata(
    op: u8,
    c: felt252,
    token: ContractAddress,
    amount: u128,
    i: SealedIntent,
    secret: felt252,
    nb: felt252,
    nq: felt252,
) -> Array<felt252> {
    let mut cd = array![op.into(), c, token.into(), amount.into()];
    for f in ser_intent(i) {
        cd.append(f);
    }
    cd.append(secret);
    cd.append(nb);
    cd.append(nq);
    cd
}

fn deposit(env: @Env, c: felt252, token: ContractAddress, amount: u256, who: ContractAddress) {
    let cd = calldata(OP_DEPOSIT, c, token, amount.try_into().unwrap(), zero_intent(), 0, 0, 0);
    let n = (*env.pool).invoke(*env.noir.contract_address, token, amount, cd, who);
    assert_eq!(n, 0);
}

fn settle(env: @Env, batch: felt252, fills: Array<SealedFill>) {
    start_cheat_caller_address(*env.noir.contract_address, *env.operator);
    (*env.noir).settle_batch(batch, fills);
    stop_cheat_caller_address(*env.noir.contract_address);
}

#[test]
fn deposit_settle_claim_round_trip() {
    let env = setup();
    let buy = intent(@env, SIDE_BUY, 1_000 * E18, BUY_SECRET);
    let sell = intent(@env, SIDE_SELL, 1_000 * E18, SELL_SECRET);
    let bc = env.noir.commitment_of(buy);
    let sc = env.noir.commitment_of(sell);

    // alice funds a buy with 120 quote (enough for 1000 base at 0.1 = 100), bob a sell with 1000 base
    deposit(@env, bc, env.quote.contract_address, 120 * E18, env.alice);
    deposit(@env, sc, env.base.contract_address, 1_000 * E18, env.bob);
    assert_eq!(env.noir.escrow_of(bc, env.quote.contract_address), 120 * E18);
    assert_eq!(env.base.balance_of(env.noir.contract_address), 1_000 * E18);

    settle(@env, 0x1, array![SealedFill { buy, sell, size: 1_000 * E18, price_x128: env.mid }]);
    let (ab, aq) = env.noir.claimable_of(bc);
    assert_eq!(ab, 1_000 * E18);
    assert_eq!(aq, 0);
    let (bb, bq) = env.noir.claimable_of(sc);
    assert_eq!(bb, 0);
    assert!(bq <= 100 * E18 && bq + 1 >= 100 * E18, "quote leg");

    // alice claims her base into a fresh note; bob claims his quote
    let n = env
        .pool
        .invoke(
            env.noir.contract_address,
            env.base.contract_address,
            0,
            calldata(OP_CLAIM, bc, env.base.contract_address, 0, zero_intent(), BUY_SECRET, 0xA1A, 0xA1B),
            env.alice,
        );
    assert_eq!(n, 1);
    assert_eq!(env.pool.note_balance(env.alice, env.base.contract_address), 1_000 * E18);
    let n2 = env
        .pool
        .invoke(
            env.noir.contract_address,
            env.base.contract_address,
            0,
            calldata(OP_CLAIM, sc, env.base.contract_address, 0, zero_intent(), SELL_SECRET, 0xB0A, 0xB0B),
            env.bob,
        );
    assert_eq!(n2, 1);
    assert_eq!(env.pool.note_balance(env.bob, env.quote.contract_address), bq);
}

#[test]
#[should_panic(expected: ('NOIR: bad secret', 'ENTRYPOINT_FAILED', 'ENTRYPOINT_FAILED'))]
fn claim_needs_the_secret() {
    let env = setup();
    let buy = intent(@env, SIDE_BUY, 1_000 * E18, BUY_SECRET);
    let sell = intent(@env, SIDE_SELL, 1_000 * E18, SELL_SECRET);
    let bc = env.noir.commitment_of(buy);
    let sc = env.noir.commitment_of(sell);
    deposit(@env, bc, env.quote.contract_address, 120 * E18, env.alice);
    deposit(@env, sc, env.base.contract_address, 1_000 * E18, env.bob);
    settle(@env, 0x1, array![SealedFill { buy, sell, size: 1_000 * E18, price_x128: env.mid }]);
    env
        .pool
        .invoke(
            env.noir.contract_address,
            env.base.contract_address,
            0,
            calldata(OP_CLAIM, bc, env.base.contract_address, 0, zero_intent(), 0xDEAD, 1, 2),
            env.alice,
        );
}

#[test]
#[should_panic(expected: 'NOIR: buy escrow')]
fn fill_cannot_exceed_escrow() {
    let env = setup();
    let buy = intent(@env, SIDE_BUY, 1_000 * E18, BUY_SECRET);
    let sell = intent(@env, SIDE_SELL, 1_000 * E18, SELL_SECRET);
    let bc = env.noir.commitment_of(buy);
    let sc = env.noir.commitment_of(sell);
    deposit(@env, bc, env.quote.contract_address, 50 * E18, env.alice); // only half the quote needed
    deposit(@env, sc, env.base.contract_address, 1_000 * E18, env.bob);
    settle(@env, 0x1, array![SealedFill { buy, sell, size: 1_000 * E18, price_x128: env.mid }]);
}

#[test]
fn refund_after_expiry_returns_unspent_escrow() {
    let env = setup();
    let buy = intent(@env, SIDE_BUY, 1_000 * E18, BUY_SECRET);
    let sell = intent(@env, SIDE_SELL, 400 * E18, SELL_SECRET);
    let bc = env.noir.commitment_of(buy);
    let sc = env.noir.commitment_of(sell);
    deposit(@env, bc, env.quote.contract_address, 120 * E18, env.alice);
    deposit(@env, sc, env.base.contract_address, 400 * E18, env.bob);
    // partial fill: 400 base at 0.1 = 40 quote spent, 80 quote left
    settle(@env, 0x1, array![SealedFill { buy, sell, size: 400 * E18, price_x128: env.mid }]);
    start_cheat_block_timestamp_global(2_000_001);
    let n = env
        .pool
        .invoke(
            env.noir.contract_address,
            env.base.contract_address,
            0,
            calldata(OP_REFUND, bc, env.base.contract_address, 0, buy, BUY_SECRET, 0x1, 0x2),
            env.alice,
        );
    assert_eq!(n, 2); // base fill + unspent quote
    assert_eq!(env.pool.note_balance(env.alice, env.base.contract_address), 400 * E18);
    let q = env.pool.note_balance(env.alice, env.quote.contract_address);
    assert!(q >= 80 * E18 && q <= 80 * E18 + 1, "unspent quote");
    assert_eq!(env.quote.balance_of(env.noir.contract_address) - env.noir.claimable_of(sc).1, 0);
}

#[test]
#[should_panic(expected: ('NOIR: not expired', 'ENTRYPOINT_FAILED', 'ENTRYPOINT_FAILED'))]
fn refund_before_expiry_reverts() {
    let env = setup();
    let buy = intent(@env, SIDE_BUY, 1_000 * E18, BUY_SECRET);
    let bc = env.noir.commitment_of(buy);
    deposit(@env, bc, env.quote.contract_address, 120 * E18, env.alice);
    env
        .pool
        .invoke(
            env.noir.contract_address,
            env.base.contract_address,
            0,
            calldata(OP_REFUND, bc, env.base.contract_address, 0, buy, BUY_SECRET, 0x1, 0x2),
            env.alice,
        );
}

#[test]
#[should_panic(expected: ('NOIR: caller not pool', 'ENTRYPOINT_FAILED'))]
fn only_the_pool_may_invoke() {
    let env = setup();
    let cd = calldata(OP_DEPOSIT, 0x1, env.base.contract_address, 1, zero_intent(), 0, 0, 0);
    starknet::syscalls::call_contract_syscall(
        env.noir.contract_address, selector!("privacy_invoke"), cd.span(),
    )
        .unwrap_syscall();
}

#[test]
#[should_panic(expected: ('NOIR: closed', 'ENTRYPOINT_FAILED', 'ENTRYPOINT_FAILED'))]
fn no_double_claim() {
    let env = setup();
    let buy = intent(@env, SIDE_BUY, 1_000 * E18, BUY_SECRET);
    let sell = intent(@env, SIDE_SELL, 1_000 * E18, SELL_SECRET);
    let bc = env.noir.commitment_of(buy);
    let sc = env.noir.commitment_of(sell);
    deposit(@env, bc, env.quote.contract_address, 120 * E18, env.alice);
    deposit(@env, sc, env.base.contract_address, 1_000 * E18, env.bob);
    settle(@env, 0x1, array![SealedFill { buy, sell, size: 1_000 * E18, price_x128: env.mid }]);
    let cd = calldata(OP_CLAIM, bc, env.base.contract_address, 0, zero_intent(), BUY_SECRET, 1, 2);
    env.pool.invoke(env.noir.contract_address, env.base.contract_address, 0, cd.clone(), env.alice);
    env.pool.invoke(env.noir.contract_address, env.base.contract_address, 0, cd, env.alice);
}

#[test]
fn commitment_fixture_for_js_parity() {
    // sdk/test/sealed.test.mjs pins these values.
    let key = noirstark::anonymizer::key_of(0x5EC);
    let i = SealedIntent {
        pair: 0xabc, side: 0, max_size: 5_000 * E18, limit_px_x128: 0x1999999999999999999999999999999a,
        expiry: 1_765_000_000, key,
    };
    println!("key_of(0x5EC) = {:x}", key);
    println!("commitment = {:x}", noirstark::anonymizer::commitment(@i));
}
