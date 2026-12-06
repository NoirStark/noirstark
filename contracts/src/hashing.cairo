//! SNIP-12 (revision 1) typed-data hashing for `Intent`.
//! Mirrors what Argent / Braavos / starknet.js produce for the typed data in
//! `sdk/typedData.js`, so the matcher can collect wallet signatures off chain and
//! the contract can re-verify them without trusting the matcher.
use core::poseidon::poseidon_hash_span;
use starknet::ContractAddress;
use crate::types::Intent;

pub const STARKNET_MESSAGE: felt252 = 'StarkNet Message';
pub const DOMAIN_NAME: felt252 = 'NoirStark';
// starknet.js (and the wallets built on it) encode numeric shortstrings as numbers.
pub const DOMAIN_VERSION: felt252 = 1;
pub const DOMAIN_REVISION: felt252 = 1;

// "StarknetDomain"("name":"shortstring","version":"shortstring","chainId":"shortstring","revision":"shortstring")
pub const STARKNET_DOMAIN_TYPE_HASH: felt252 = selector!(
    "\"StarknetDomain\"(\"name\":\"shortstring\",\"version\":\"shortstring\",\"chainId\":\"shortstring\",\"revision\":\"shortstring\")",
);

// "Intent"("trader":"ContractAddress","pair":"felt","side":"u128","maxSize":"u256","limitPxX128":"u256","expiry":"timestamp","nonce":"felt")"u256"("low":"u128","high":"u128")
pub const INTENT_TYPE_HASH: felt252 = selector!(
    "\"Intent\"(\"trader\":\"ContractAddress\",\"pair\":\"felt\",\"side\":\"u128\",\"maxSize\":\"u256\",\"limitPxX128\":\"u256\",\"expiry\":\"timestamp\",\"nonce\":\"felt\")\"u256\"(\"low\":\"u128\",\"high\":\"u128\")",
);

// "u256"("low":"u128","high":"u128")
pub const U256_TYPE_HASH: felt252 = selector!("\"u256\"(\"low\":\"u128\",\"high\":\"u128\")");

pub fn domain_hash(chain_id: felt252) -> felt252 {
    poseidon_hash_span(
        array![STARKNET_DOMAIN_TYPE_HASH, DOMAIN_NAME, DOMAIN_VERSION, chain_id, DOMAIN_REVISION]
            .span(),
    )
}

pub fn u256_struct_hash(v: u256) -> felt252 {
    poseidon_hash_span(array![U256_TYPE_HASH, v.low.into(), v.high.into()].span())
}

pub fn intent_struct_hash(intent: @Intent) -> felt252 {
    let trader: felt252 = (*intent.trader).into();
    poseidon_hash_span(
        array![
            INTENT_TYPE_HASH,
            trader,
            *intent.pair,
            (*intent.side).into(),
            u256_struct_hash(*intent.max_size),
            u256_struct_hash(*intent.limit_px_x128),
            (*intent.expiry).into(),
            *intent.nonce,
        ]
            .span(),
    )
}

/// Full SNIP-12 message hash the trader's account signed.
pub fn intent_message_hash(intent: @Intent, chain_id: felt252) -> felt252 {
    let account: felt252 = (*intent.trader).into();
    poseidon_hash_span(
        array![STARKNET_MESSAGE, domain_hash(chain_id), account, intent_struct_hash(intent)].span(),
    )
}

pub fn pair_id(base: ContractAddress, quote: ContractAddress) -> felt252 {
    let b: felt252 = base.into();
    let q: felt252 = quote.into();
    poseidon_hash_span(array!['NoirStark.pair', b, q].span())
}
