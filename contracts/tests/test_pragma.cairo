use noirstark::pragma_oracle::{IPragmaOracleDispatcher, IPragmaOracleDispatcherTrait};
use snforge_std::{
    ContractClassTrait, DeclareResultTrait, declare, start_cheat_block_timestamp_global,
    start_cheat_caller_address, stop_cheat_caller_address,
};
use starknet::ContractAddress;

fn deploy(name: ByteArray, calldata: Array<felt252>) -> ContractAddress {
    let cls = declare(name).unwrap().contract_class();
    let (addr, _) = cls.deploy(@calldata).unwrap();
    addr
}

fn set(pragma: ContractAddress, pair: felt252, price: u128, dec: u32, updated: u64, sources: u32) {
    starknet::syscalls::call_contract_syscall(
        pragma,
        selector!("set"),
        array![pair, price.into(), dec.into(), updated.into(), sources.into()].span(),
    )
        .unwrap();
}

#[test]
fn strk_usdc_from_pragma_medians_matches_market_quote() {
    start_cheat_block_timestamp_global(1_796_671_600);
    let owner: ContractAddress = 0xA11CE.try_into().unwrap();
    let strk: ContractAddress = 0x4718.try_into().unwrap();
    let usdc: ContractAddress = 0x53c9.try_into().unwrap();
    let pragma = deploy("MockPragma", array![]);
    // the live values read from Pragma mainnet on 2026-12-07
    set(pragma, 'STRK/USD', 5_330_260, 8, 1_796_671_421, 10);
    set(pragma, 'USDC/USD', 999_939, 6, 1_796_671_421, 9);
    let oracle = IPragmaOracleDispatcher {
        contract_address: deploy("PragmaOracle", array![owner.into(), pragma.into(), 3600, 3]),
    };
    start_cheat_caller_address(oracle.contract_address, owner);
    oracle.register_feed(strk, 'STRK/USD', 18);
    oracle.register_feed(usdc, 'USDC/USD', 6);
    stop_cheat_caller_address(oracle.contract_address);
    let px = oracle.get_price_x128_over_last(strk, usdc, 60);
    // 0.0533026 / 0.999939 USDC per STRK, in raw units: × 1e6 / 1e18 → × 2^128
    // sdk: priceToX128('0.05330585', 18, 6) ≈ 18136...; check the price in 1e-8 USDC terms
    let usdc_per_strk_e8 = px * 100_000_000 * 1_000_000_000_000_000_000 / 1_000_000 / 0x100000000000000000000000000000000;
    assert!(usdc_per_strk_e8 >= 5_330_000 && usdc_per_strk_e8 <= 5_331_000, "px {}", usdc_per_strk_e8);
}

#[test]
#[should_panic(expected: 'PRAGMA: stale')]
fn stale_feed_reverts() {
    start_cheat_block_timestamp_global(1_796_680_000); // > 1 h after the update
    let owner: ContractAddress = 0xA11CE.try_into().unwrap();
    let strk: ContractAddress = 0x4718.try_into().unwrap();
    let usdc: ContractAddress = 0x53c9.try_into().unwrap();
    let pragma = deploy("MockPragma", array![]);
    set(pragma, 'STRK/USD', 5_330_260, 8, 1_796_671_421, 10);
    set(pragma, 'USDC/USD', 999_939, 6, 1_796_671_421, 9);
    let oracle = IPragmaOracleDispatcher {
        contract_address: deploy("PragmaOracle", array![owner.into(), pragma.into(), 3600, 3]),
    };
    start_cheat_caller_address(oracle.contract_address, owner);
    oracle.register_feed(strk, 'STRK/USD', 18);
    oracle.register_feed(usdc, 'USDC/USD', 6);
    stop_cheat_caller_address(oracle.contract_address);
    oracle.get_price_x128_over_last(strk, usdc, 60);
}

#[test]
#[should_panic(expected: 'PRAGMA: few sources')]
fn few_sources_reverts() {
    start_cheat_block_timestamp_global(1_796_671_600);
    let owner: ContractAddress = 0xA11CE.try_into().unwrap();
    let strk: ContractAddress = 0x4718.try_into().unwrap();
    let usdc: ContractAddress = 0x53c9.try_into().unwrap();
    let pragma = deploy("MockPragma", array![]);
    set(pragma, 'STRK/USD', 5_330_260, 8, 1_796_671_421, 1);
    set(pragma, 'USDC/USD', 999_939, 6, 1_796_671_421, 9);
    let oracle = IPragmaOracleDispatcher {
        contract_address: deploy("PragmaOracle", array![owner.into(), pragma.into(), 3600, 3]),
    };
    start_cheat_caller_address(oracle.contract_address, owner);
    oracle.register_feed(strk, 'STRK/USD', 18);
    oracle.register_feed(usdc, 'USDC/USD', 6);
    stop_cheat_caller_address(oracle.contract_address);
    oracle.get_price_x128_over_last(strk, usdc, 60);
}
